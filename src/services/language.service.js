const Language = require('../models/language.model');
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

const generateUniqueLanguageSlug = async (name) => {
    const baseSlug = generateSlug(name) || `language-${Date.now()}`;
    let slug = baseSlug;
    let counter = 1;

    while (await Language.exists({ slug })) {
        slug = `${baseSlug}-${counter}`;
        counter += 1;
    }
    return slug;
};

// PUBLIC / SELLER: Get all active languages for dropdowns
const getActiveLanguages = async () => {
    const languages = await Language.find({ isActive: true })
        .select('name code')
        .sort({ name: 1 })
        .lean();

    return {
        languages: languages.map((lang) => lang.name)
    };
};

// ADMIN: Create single language
const adminCreateLanguage = async (adminId, payload) => {
    const { name, code = null, isActive = true } = payload;

    const existing = await Language.findOne({ name: name.trim() }).collation({
        locale: 'en',
        strength: 2
    });

    if (existing) {
        throw ApiError(409, `Language '${existing.name}' already exists`);
    }

    const slug = await generateUniqueLanguageSlug(name);

    const language = await Language.create({
        name: name.trim(),
        code,
        slug,
        isActive,
        createdBy: adminId
    });

    return language;
};

// ADMIN: Bulk create languages (skips duplicates gracefully)
const adminBulkCreateLanguages = async (adminId, languageItems = []) => {
    const existingDocs = await Language.find({}).select('name').lean();
    const existingSet = new Set(existingDocs.map((doc) => doc.name.trim().toLowerCase()));

    const toInsert = [];
    const skipped = [];

    for (const item of languageItems) {
        const cleanName = (typeof item === 'string' ? item : item.name).trim();
        const cleanCode =
            typeof item === 'object' && item.code ? item.code.trim().toLowerCase() : null;

        if (existingSet.has(cleanName.toLowerCase())) {
            skipped.push(cleanName);
        } else {
            existingSet.add(cleanName.toLowerCase());
            const slug = await generateUniqueLanguageSlug(cleanName);
            toInsert.push({
                name: cleanName,
                code: cleanCode,
                slug,
                isActive: true,
                createdBy: adminId
            });
        }
    }

    const created = toInsert.length > 0 ? await Language.insertMany(toInsert) : [];

    return {
        insertedCount: created.length,
        skippedCount: skipped.length,
        skipped,
        languages: created
    };
};

// ADMIN: List all languages
const adminListLanguages = async (query) => {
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

    const [languages, total] = await Promise.all([
        Language.find(filter)
            .populate('createdBy', 'name email')
            .sort({ name: 1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        Language.countDocuments(filter)
    ]);

    return {
        languages,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
        }
    };
};

// ADMIN: Update language name / code / active flag + sync existing Website documents
const adminUpdateLanguage = async (languageId, payload) => {
    const language = await Language.findById(languageId);
    if (!language) {
        throw ApiError(404, 'Language not found');
    }

    const oldLanguageName = language.name;

    if (payload.name && payload.name.trim().toLowerCase() !== language.name.toLowerCase()) {
        const duplicate = await Language.findOne({
            _id: { $ne: languageId },
            name: payload.name.trim()
        }).collation({ locale: 'en', strength: 2 });

        if (duplicate) {
            throw ApiError(409, `Language '${duplicate.name}' already exists`);
        }

        language.name = payload.name.trim();
        language.slug = await generateUniqueLanguageSlug(payload.name);
    }

    if (payload.code !== undefined) {
        language.code = payload.code;
    }

    if (typeof payload.isActive === 'boolean') {
        language.isActive = payload.isActive;
    }

    await language.save();

    if (oldLanguageName !== language.name) {
        await Website.updateMany(
            { languages: oldLanguageName },
            { $set: { 'languages.$[elem]': language.name } },
            { arrayFilters: [{ elem: oldLanguageName }] }
        );
    }

    return language;
};

module.exports = {
    getActiveLanguages,
    adminCreateLanguage,
    adminBulkCreateLanguages,
    adminListLanguages,
    adminUpdateLanguage
};