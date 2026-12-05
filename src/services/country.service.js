const Country = require('../models/country.model');
const Website = require('../models/website.model');
const ApiError = require('../utils/ApiError');

const generateSlug = (text) =>
    text
        .toString()
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-');

const generateUniqueCountrySlug = async (name) => {
    const baseSlug = generateSlug(name) || `country-${Date.now()}`;
    let slug = baseSlug;
    let counter = 1;

    while (await Country.exists({ slug })) {
        slug = `${baseSlug}-${counter}`;
        counter += 1;
    }
    return slug;
};

// PUBLIC / SELLER: Get all active countries for dropdowns
const getActiveCountries = async () => {
    const countries = await Country.find({ isActive: true })
        .select('name code')
        .sort({ name: 1 })
        .lean();

    return {
        countries: countries.map((country) => country.name)
    };
};

// ADMIN: Create single country
const adminCreateCountry = async (adminId, payload) => {
    const { name, code = null, isActive = true } = payload;

    const existing = await Country.findOne({ name: name.trim() }).collation({
        locale: 'en',
        strength: 2
    });

    if (existing) {
        throw ApiError(409, `Country '${existing.name}' already exists`);
    }

    const slug = await generateUniqueCountrySlug(name);

    const country = await Country.create({
        name: name.trim(),
        code,
        slug,
        isActive,
        createdBy: adminId
    });

    return country;
};

// ADMIN: Bulk create countries (skips duplicates gracefully)
const adminBulkCreateCountries = async (adminId, countryItems = []) => {
    const existingDocs = await Country.find({}).select('name').lean();
    const existingSet = new Set(existingDocs.map((doc) => doc.name.trim().toLowerCase()));

    const toInsert = [];
    const skipped = [];

    for (const item of countryItems) {
        const cleanName = (typeof item === 'string' ? item : item.name).trim();
        const cleanCode =
            typeof item === 'object' && item.code ? item.code.trim().toUpperCase() : null;

        if (existingSet.has(cleanName.toLowerCase())) {
            skipped.push(cleanName);
        } else {
            existingSet.add(cleanName.toLowerCase());
            const slug = await generateUniqueCountrySlug(cleanName);
            toInsert.push({
                name: cleanName,
                code: cleanCode,
                slug,
                isActive: true,
                createdBy: adminId
            });
        }
    }

    const created = toInsert.length > 0 ? await Country.insertMany(toInsert) : [];

    return {
        insertedCount: created.length,
        skippedCount: skipped.length,
        skipped,
        countries: created
    };
};

// ADMIN: List all countries
const adminListCountries = async (query) => {
    const { page = 1, limit = 50, isActive, search } = query;

    const filter = {};
    if (typeof isActive === 'boolean') filter.isActive = isActive;
    if (search) {
        filter.$or = [
            { name: { $regex: search, $options: 'i' } },
            { code: { $regex: search, $options: 'i' } }
        ];
    }

    const skip = (page - 1) * limit;

    const [countries, total] = await Promise.all([
        Country.find(filter)
            .populate('createdBy', 'name email')
            .sort({ name: 1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        Country.countDocuments(filter)
    ]);

    return {
        countries,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
        }
    };
};

// ADMIN: Update country name / code / active flag + sync existing Website documents
const adminUpdateCountry = async (countryId, payload) => {
    const country = await Country.findById(countryId);
    if (!country) {
        throw ApiError(404, 'Country not found');
    }

    const oldCountryName = country.name;

    if (payload.name && payload.name.trim().toLowerCase() !== country.name.toLowerCase()) {
        const duplicate = await Country.findOne({
            _id: { $ne: countryId },
            name: payload.name.trim()
        }).collation({ locale: 'en', strength: 2 });

        if (duplicate) {
            throw ApiError(409, `Country '${duplicate.name}' already exists`);
        }

        country.name = payload.name.trim();
        country.slug = await generateUniqueCountrySlug(payload.name);
    }

    if (payload.code !== undefined) {
        country.code = payload.code;
    }

    if (typeof payload.isActive === 'boolean') {
        country.isActive = payload.isActive;
    }

    await country.save();

    if (oldCountryName !== country.name) {
        await Promise.all([
            Website.updateMany(
                { country: oldCountryName },
                { $set: { country: country.name } }
            ),
            Website.updateMany(
                { otherCountries: oldCountryName },
                { $set: { 'otherCountries.$[elem]': country.name } },
                { arrayFilters: [{ elem: oldCountryName }] }
            )
        ]);
    }

    return country;
};

module.exports = {
    getActiveCountries,
    adminCreateCountry,
    adminBulkCreateCountries,
    adminListCountries,
    adminUpdateCountry
};