const fs = require('fs');
const csv = require('csv-parser');
const Website = require('../models/website.model');
const User = require('../models/user.model');
const Category = require('../models/category.model');
const ApiError = require('../utils/ApiError');
const { csvWebsiteRowSchema } = require('../validations/website.validation');
const { generateDomainSlug } = require('../utils/slugify');

const MAX_CSV_ROWS = 500;

const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const generateCategorySlugText = (text = '') =>
    String(text)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-');

const generateUniqueCategorySlug = async (name) => {
    const baseSlug = generateCategorySlugText(name) || `category-${Date.now()}`;
    let slug = baseSlug;
    let counter = 1;

    while (await Category.exists({ slug })) {
        slug = `${baseSlug}-${counter}`;
        counter += 1;
    }
    return slug;
};

const buildWebsiteIdentifierQuery = (identifier) => {
    const clean = String(identifier).trim();
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(clean);
    return isObjectId ? { _id: clean } : { slug: clean.toLowerCase() };
};

const cleanCsvIssueMessage = (field, rawMessage = '') => {
    if (rawMessage.includes('received undefined') || rawMessage === 'Required') {
        return `${field} is required`;
    }
    if (rawMessage.startsWith('Invalid input: expected')) {
        return `Invalid ${field} format`;
    }
    return rawMessage;
};

// STRICT Validator (Used for Bulk CSV Upload & Admin Website Activation Guard)
const validateAndNormalizeCategoryData = async (categoryName, subCategories = []) => {
    const cleanCat = String(categoryName || '').trim();

    const categoryDoc = await Category.findOne({
        status: 'APPROVED',
        isActive: true,
        name: { $regex: new RegExp(`^${escapeRegex(cleanCat)}$`, 'i') }
    })
        .select('name subCategories')
        .lean();

    if (!categoryDoc) {
        throw ApiError(400, `Category '${categoryName}' is invalid or not approved yet.`, [
            { field: 'category', message: `Category '${categoryName}' is invalid or not approved yet.` }
        ]);
    }

    const approvedSubMap = new Map(
        (categoryDoc.subCategories || [])
            .filter((sub) => sub.status === 'APPROVED' && sub.isActive === true)
            .map((sub) => [sub.name.trim().toLowerCase(), sub.name])
    );

    const normalizedSubCategories = [];
    const invalidSubCategories = [];

    for (const subName of subCategories) {
        const matchedName = approvedSubMap.get(String(subName).trim().toLowerCase());
        if (matchedName) {
            if (!normalizedSubCategories.includes(matchedName)) {
                normalizedSubCategories.push(matchedName);
            }
        } else {
            invalidSubCategories.push(subName);
        }
    }

    if (invalidSubCategories.length > 0) {
        const msg = `Invalid or unapproved subcategories for '${categoryDoc.name}': ${invalidSubCategories.join(', ')}`;
        throw ApiError(400, msg, [{ field: 'subCategories', message: msg }]);
    }

    if (normalizedSubCategories.length === 0) {
        throw ApiError(400, 'Please select at least 1 approved subcategory', [
            { field: 'subCategories', message: 'Please select at least 1 approved subcategory' }
        ]);
    }

    return {
        category: categoryDoc.name,
        subCategories: normalizedSubCategories
    };
};

// SMART Resolver (Used when Seller adds/updates a website with Approved OR Custom Category/SubCategories)
const resolveOrRequestCategoryForWebsite = async (sellerId, categoryName, subCategories = []) => {
    const cleanCatName = String(categoryName || '').trim();

    const existingCategory = await Category.findOne({
        name: { $regex: new RegExp(`^${escapeRegex(cleanCatName)}$`, 'i') }
    });

    // CASE 1: Category pehle se DB mein hai (APPROVED / PENDING / REJECTED)
    if (existingCategory) {
        if (existingCategory.status === 'REJECTED') {
            throw ApiError(
                400,
                `Category '${existingCategory.name}' was rejected by admin. Please choose another or request a different category.`,
                [{ field: 'category', message: `Category '${existingCategory.name}' was rejected by admin.` }]
            );
        }

        if (existingCategory.status === 'APPROVED' && !existingCategory.isActive) {
            throw ApiError(400, `Category '${existingCategory.name}' is currently inactive.`, [
                { field: 'category', message: `Category '${existingCategory.name}' is currently inactive.` }
            ]);
        }

        const existingSubMap = new Map(
            (existingCategory.subCategories || []).map((sub) => [sub.name.trim().toLowerCase(), sub])
        );

        const normalizedSubCategories = [];
        const newPendingSubsToPush = [];
        let hasPendingSubCategories = existingCategory.status === 'PENDING';

        for (const rawSub of subCategories) {
            const cleanSub = String(rawSub).trim();
            const key = cleanSub.toLowerCase();
            const matchedSub = existingSubMap.get(key);

            if (matchedSub) {
                if (matchedSub.status === 'REJECTED') {
                    throw ApiError(
                        400,
                        `Subcategory '${matchedSub.name}' under '${existingCategory.name}' was rejected by admin.`,
                        [{ field: 'subCategories', message: `Subcategory '${matchedSub.name}' was rejected by admin.` }]
                    );
                }
                if (matchedSub.status === 'APPROVED' && !matchedSub.isActive) {
                    throw ApiError(
                        400,
                        `Subcategory '${matchedSub.name}' under '${existingCategory.name}' is currently inactive.`,
                        [{ field: 'subCategories', message: `Subcategory '${matchedSub.name}' is currently inactive.` }]
                    );
                }
                if (matchedSub.status === 'PENDING') {
                    hasPendingSubCategories = true;
                }
                if (!normalizedSubCategories.includes(matchedSub.name)) {
                    normalizedSubCategories.push(matchedSub.name);
                }
            } else {
                // Custom SubCategory inside existing category -> push as PENDING for Admin approval
                newPendingSubsToPush.push({
                    name: cleanSub,
                    slug: generateCategorySlugText(cleanSub),
                    status: 'PENDING',
                    isActive: true,
                    createdBy: sellerId,
                    createdByRole: 'SELLER'
                });
                normalizedSubCategories.push(cleanSub);
                hasPendingSubCategories = true;
            }
        }

        if (newPendingSubsToPush.length > 0) {
            existingCategory.subCategories.push(...newPendingSubsToPush);
            await existingCategory.save();
        }

        return {
            category: existingCategory.name,
            subCategories: normalizedSubCategories,
            categoryApproval: {
                isNewCategoryRequested: false,
                hasPendingSubCategories,
                categoryStatus: existingCategory.status,
                newlyRequestedSubCategories: newPendingSubsToPush.map((s) => s.name)
            }
        };
    }

    // CASE 2: Bilkul Nayi Custom Category + SubCategories -> Create PENDING Category for Admin
    const slug = await generateUniqueCategorySlug(cleanCatName);
    const cleanedSubNames = [...new Set(subCategories.map((s) => String(s).trim()))];

    const newCategory = await Category.create({
        name: cleanCatName,
        slug,
        status: 'PENDING',
        isActive: true,
        createdBy: sellerId,
        createdByRole: 'SELLER',
        subCategories: cleanedSubNames.map((subName) => ({
            name: subName,
            slug: generateCategorySlugText(subName),
            status: 'PENDING',
            isActive: true,
            createdBy: sellerId,
            createdByRole: 'SELLER'
        }))
    });

    return {
        category: newCategory.name,
        subCategories: cleanedSubNames,
        categoryApproval: {
            isNewCategoryRequested: true,
            hasPendingSubCategories: true,
            categoryStatus: 'PENDING',
            newlyRequestedSubCategories: cleanedSubNames
        }
    };
};

const getDomainRegistrationHistory = async (domain) => {
    const previousListings = await Website.find({ domain })
        .select('createdAt price isVerified status')
        .sort({ createdAt: 1 })
        .lean();

    return {
        domain,
        isAlreadyListed: previousListings.length > 0,
        alreadyRegisteredCount: previousListings.length,
        history: previousListings.map((item, index) => ({
            position: index + 1,
            registeredAt: item.createdAt,
            price: item.price,
            isVerified: item.isVerified
        }))
    };
};

const addSingleWebsite = async (sellerId, validatedData) => {
    const { domain } = validatedData;

    const alreadyAddedBySelf = await Website.findOne({ sellerId, domain }).lean();
    if (alreadyAddedBySelf) {
        throw ApiError(409, `You have already registered this domain '${domain}'.`, [
            { field: 'domain', message: `You have already registered this domain '${domain}'.` }
        ]);
    }

    // Resolve Approved Category/SubCategories OR Auto-Create PENDING Request for Admin
    const resolvedCategory = await resolveOrRequestCategoryForWebsite(
        sellerId,
        validatedData.category,
        validatedData.subCategories
    );

    const totalPreviousSellers = await Website.countDocuments({ domain });
    const slug = await generateDomainSlug(Website, domain);

    const newWebsite = await Website.create({
        sellerId,
        domain: validatedData.domain,
        slug,
        country: validatedData.country,
        otherCountriesCount: validatedData.otherCountriesCount ?? 0,
        category: resolvedCategory.category,
        subCategories: resolvedCategory.subCategories,
        language: validatedData.language,

        // Commercial Details
        price: validatedData.price,
        contentWritingPrice: validatedData.contentWritingPrice ?? 0,
        turnaroundDays: validatedData.turnaroundDays,
        maxLinksAllowed: validatedData.maxLinksAllowed ?? 2,
        linkType: validatedData.linkType ?? 'DoFollow',
        samplePostUrl: validatedData.samplePostUrl ?? null,

        mozDA: validatedData.mozDA ?? null,
        ahrefsDR: validatedData.ahrefsDR ?? null,
        semrushAS: validatedData.semrushAS ?? null,
        monthlyTraffic: validatedData.monthlyTraffic ?? null,
        semrushTraffic: validatedData.semrushTraffic ?? null,
        ahrefsTraffic: validatedData.ahrefsTraffic ?? null,
        followedBacklinks: validatedData.followedBacklinks ?? null,
        noFollowedBacklinks: validatedData.noFollowedBacklinks ?? null,
        domainAge: validatedData.domainAge ?? null,
        totalDeals: validatedData.totalDeals ?? 0,

        isVerified: false,
        status: 'PENDING_VERIFICATION'
    });

    return {
        website: newWebsite,
        categoryApproval: resolvedCategory.categoryApproval,
        domainStats: {
            alreadyRegisteredCount: totalPreviousSellers,
            message:
                totalPreviousSellers > 0
                    ? `${totalPreviousSellers} other seller(s) have listed this domain previously.`
                    : 'Congratulations! You are the first seller to register this domain.'
        }
    };
};

const processBulkCsvUpload = async (sellerId, filePath) => {
    return new Promise((resolve, reject) => {
        const rows = [];
        const parsingErrors = [];
        let rowNumber = 1;
        let rowLimitExceeded = false;

        const stream = fs.createReadStream(filePath).pipe(csv());

        stream
            .on('data', (rawRow) => {
                rowNumber++;

                if (rowNumber - 1 > MAX_CSV_ROWS) {
                    rowLimitExceeded = true;
                    stream.destroy();
                    return;
                }

                const mappedInput = {
                    domain: rawRow.domain ?? rawRow.Domain,
                    country: rawRow.country ?? rawRow.Country,
                    otherCountriesCount: rawRow.otherCountriesCount ?? rawRow.OtherCountriesCount,
                    category: rawRow.category ?? rawRow.Category,
                    subCategories: rawRow.subCategories ?? rawRow.SubCategories,
                    price: rawRow.price ?? rawRow.Price,
                    contentWritingPrice: rawRow.contentWritingPrice ?? rawRow.ContentWritingPrice,
                    turnaroundDays: rawRow.turnaroundDays ?? rawRow.TurnaroundDays,
                    maxLinksAllowed: rawRow.maxLinksAllowed ?? rawRow.MaxLinksAllowed,
                    linkType: rawRow.linkType ?? rawRow.LinkType,
                    language: rawRow.language ?? rawRow.Language,
                    mozDA: rawRow.mozDA ?? rawRow.MozDA,
                    ahrefsDR: rawRow.ahrefsDR ?? rawRow.AhrefsDR,
                    semrushAS: rawRow.semrushAS ?? rawRow.SemrushAS,
                    monthlyTraffic: rawRow.monthlyTraffic ?? rawRow.MonthlyTraffic,
                    semrushTraffic: rawRow.semrushTraffic ?? rawRow.SemrushTraffic,
                    ahrefsTraffic: rawRow.ahrefsTraffic ?? rawRow.AhrefsTraffic,
                    followedBacklinks: rawRow.followedBacklinks ?? rawRow.FollowedBacklinks,
                    noFollowedBacklinks: rawRow.noFollowedBacklinks ?? rawRow.NoFollowedBacklinks,
                    domainAge: rawRow.domainAge ?? rawRow.DomainAge,
                    totalDeals: rawRow.totalDeals ?? rawRow.TotalDeals,
                    samplePostUrl: rawRow.samplePostUrl ?? rawRow.SamplePostUrl
                };

                // Skip completely blank rows
                const hasAnyValue = Object.values(mappedInput).some(
                    (val) => val !== undefined && val !== null && String(val).trim() !== ''
                );
                if (!hasAnyValue) return;

                const parsed = csvWebsiteRowSchema.safeParse(mappedInput);
                if (!parsed.success) {
                    const issues = parsed.error.issues || parsed.error.errors || [];
                    const fieldErrors = {};
                    for (const issue of issues) {
                        const field = issue.path[0] || 'row';
                        if (!fieldErrors[field]) {
                            fieldErrors[field] = cleanCsvIssueMessage(field, issue.message);
                        }
                    }

                    parsingErrors.push({
                        row: rowNumber,
                        domain: String(mappedInput.domain || 'N/A').trim(),
                        errors: fieldErrors
                    });
                    return;
                }

                rows.push({
                    _rowNumber: rowNumber,
                    sellerId,
                    ...parsed.data,
                    isVerified: false,
                    status: 'PENDING_VERIFICATION'
                });
            })
            .on('close', () => {
                if (rowLimitExceeded) {
                    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
                    return reject(
                        ApiError(400, `Maximum ${MAX_CSV_ROWS} rows are allowed per CSV upload.`, [
                            { field: 'file', message: `CSV exceeds maximum limit of ${MAX_CSV_ROWS} rows` }
                        ])
                    );
                }
            })
            .on('end', async () => {
                if (rowLimitExceeded) return;

                if (fs.existsSync(filePath)) {
                    fs.unlinkSync(filePath);
                }

                if (rows.length === 0) {
                    return resolve({
                        totalRowsInCsv: rowNumber - 1,
                        successfullyInserted: 0,
                        failedOrSkipped: parsingErrors.length,
                        errors: parsingErrors
                    });
                }

                try {
                    const domainList = rows.map((r) => r.domain);

                    const [alreadyOwned, existingSlugDocs, approvedCategories] = await Promise.all([
                        Website.find({
                            sellerId,
                            domain: { $in: domainList }
                        })
                            .select('domain')
                            .lean(),
                        Website.find({
                            domain: { $in: domainList }
                        })
                            .select('slug')
                            .lean(),
                        Category.find({
                            status: 'APPROVED',
                            isActive: true
                        })
                            .select('name subCategories')
                            .lean()
                    ]);

                    // Build fast O(1) lookup map for all approved categories & subcategories
                    const approvedCategoryMap = new Map();
                    for (const catDoc of approvedCategories) {
                        const subMap = new Map(
                            (catDoc.subCategories || [])
                                .filter((sub) => sub.status === 'APPROVED' && sub.isActive === true)
                                .map((sub) => [sub.name.trim().toLowerCase(), sub.name])
                        );
                        approvedCategoryMap.set(catDoc.name.trim().toLowerCase(), {
                            name: catDoc.name,
                            subMap
                        });
                    }

                    const alreadyOwnedSet = new Set(alreadyOwned.map((w) => w.domain));
                    const validRows = [];
                    const seenInCurrentBatch = new Set();
                    const reservedSlugs = new Set(existingSlugDocs.map((w) => w.slug));

                    for (const row of rows) {
                        const { _rowNumber, ...cleanRowData } = row;
                        const rowErrors = {};

                        if (alreadyOwnedSet.has(cleanRowData.domain)) {
                            rowErrors.domain = 'You have already listed this domain previously';
                        } else if (seenInCurrentBatch.has(cleanRowData.domain)) {
                            rowErrors.domain = 'Duplicate entry inside the same CSV';
                        }

                        // Validate dynamic category & subcategories
                        const catEntry = approvedCategoryMap.get(cleanRowData.category.trim().toLowerCase());
                        if (!catEntry) {
                            rowErrors.category = `Category '${cleanRowData.category}' is invalid or not approved`;
                        } else {
                            const normalizedSubs = [];
                            const invalidSubs = [];
                            for (const subName of cleanRowData.subCategories) {
                                const matchedSub = catEntry.subMap.get(subName.trim().toLowerCase());
                                if (matchedSub) {
                                    if (!normalizedSubs.includes(matchedSub)) {
                                        normalizedSubs.push(matchedSub);
                                    }
                                } else {
                                    invalidSubs.push(subName);
                                }
                            }

                            if (invalidSubs.length > 0) {
                                rowErrors.subCategories = `Invalid or unapproved subcategories for '${catEntry.name}': ${invalidSubs.join(', ')}`;
                            } else {
                                cleanRowData.category = catEntry.name;
                                cleanRowData.subCategories = normalizedSubs;
                            }
                        }

                        if (Object.keys(rowErrors).length > 0) {
                            parsingErrors.push({
                                row: _rowNumber,
                                domain: cleanRowData.domain,
                                errors: rowErrors
                            });
                        } else {
                            seenInCurrentBatch.add(cleanRowData.domain);
                            cleanRowData.slug = await generateDomainSlug(
                                Website,
                                cleanRowData.domain,
                                reservedSlugs
                            );
                            validRows.push(cleanRowData);
                        }
                    }

                    let insertedCount = 0;
                    if (validRows.length > 0) {
                        const result = await Website.insertMany(validRows, { ordered: false });
                        insertedCount = result.length;
                    }

                    return resolve({
                        totalRowsInCsv: rowNumber - 1,
                        successfullyInserted: insertedCount,
                        failedOrSkipped: parsingErrors.length,
                        errors: parsingErrors
                    });
                } catch (dbErr) {
                    return resolve({
                        totalRowsInCsv: rowNumber - 1,
                        successfullyInserted: dbErr.result?.nInserted || 0,
                        failedOrSkipped: parsingErrors.length + (dbErr.writeErrors?.length || 0),
                        errors: parsingErrors
                    });
                }
            })
            .on('error', (err) => {
                if (fs.existsSync(filePath)) {
                    fs.unlinkSync(filePath);
                }
                return reject(err);
            });
    });
};

const getSellerWebsitesList = async (sellerId, { page = 1, limit = 10, status, category, subCategory, country, search }) => {
    const filter = { sellerId };

    if (status) filter.status = status;
    if (category && category !== 'All') filter.category = category;
    if (subCategory && subCategory !== 'All') filter.subCategories = subCategory;
    if (country) filter.country = country;
    if (search) {
        filter.domain = { $regex: escapeRegex(search), $options: 'i' };
    }

    const skip = (page - 1) * limit;

    const [websites, total] = await Promise.all([
        Website.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        Website.countDocuments(filter)
    ]);

    return {
        websites,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
        }
    };
};

const getPublicMarketplaceList = async ({ page = 1, limit = 10, category, subCategory, country, search }) => {
    const activeSellerIds = await User.find({
        role: 'SELLER',
        status: 'ACTIVE',
        isDeleted: { $ne: true }
    }).distinct('_id');

    const filter = {
        sellerId: { $in: activeSellerIds },
        status: 'ACTIVE',
        isVerified: true
    };

    if (category && category !== 'All') filter.category = category;
    if (subCategory && subCategory !== 'All') filter.subCategories = subCategory;
    if (country) filter.country = country;
    if (search) {
        filter.domain = { $regex: escapeRegex(search), $options: 'i' };
    }

    const skip = (page - 1) * limit;

    const [websites, total] = await Promise.all([
        Website.find(filter)
            .select('-sellerId -isVerified -status -verifiedAt -adminReviewNotes -createdAt -updatedAt -__v')
            .sort({ totalDeals: -1, ahrefsDR: -1, createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        Website.countDocuments(filter)
    ]);

    return {
        websites,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
        }
    };
};

const getAdminWebsitesList = async ({ page = 1, limit = 10, status, sellerId, category, subCategory, country, search }) => {
    const filter = {};

    if (status) filter.status = status;
    if (sellerId) filter.sellerId = sellerId;
    if (category && category !== 'All') filter.category = category;
    if (subCategory && subCategory !== 'All') filter.subCategories = subCategory;
    if (country) filter.country = country;
    if (search) {
        filter.domain = { $regex: escapeRegex(search), $options: 'i' };
    }

    const skip = (page - 1) * limit;

    const [websites, total, statusBreakdown] = await Promise.all([
        Website.find(filter)
            .populate('sellerId', 'name email role socialProfiles status isDeleted')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        Website.countDocuments(filter),
        Website.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }])
    ]);

    const summaryCounts = {
        ALL: 0,
        PENDING_VERIFICATION: 0,
        ACTIVE: 0,
        REJECTED: 0,
        SUSPENDED: 0
    };

    for (const item of statusBreakdown) {
        if (summaryCounts[item._id] !== undefined) {
            summaryCounts[item._id] = item.count;
            summaryCounts.ALL += item.count;
        }
    }

    return {
        summaryCounts,
        websites,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
        }
    };
};

const getAdminWebsiteById = async (identifier) => {
    const website = await Website.findOne(buildWebsiteIdentifierQuery(identifier))
        .populate('sellerId', 'name email role socialProfiles status isDeleted createdAt')
        .lean();

    if (!website) {
        throw ApiError(404, 'Website listing not found');
    }

    return website;
};

const reviewAndVerifyWebsite = async (identifier, reviewData) => {
    const website = await Website.findOne(buildWebsiteIdentifierQuery(identifier));
    if (!website) {
        throw ApiError(404, 'Website listing not found');
    }

    const { status, adminReviewNotes, category, subCategories, ...seoMetrics } = reviewData;

    if (category && subCategories) {
        const normalizedCategory = await validateAndNormalizeCategoryData(category, subCategories);
        website.category = normalizedCategory.category;
        website.subCategories = normalizedCategory.subCategories;
    }

    // GUARDRAIL: Website ko ACTIVE karne se pehle ensure karo ki uski Category & SubCategories APPROVED hon
    if (status === 'ACTIVE') {
        try {
            const verifiedCat = await validateAndNormalizeCategoryData(
                website.category,
                website.subCategories
            );
            website.category = verifiedCat.category;
            website.subCategories = verifiedCat.subCategories;
        } catch (err) {
            throw ApiError(
                400,
                `Cannot activate website until its category ('${website.category}') and subcategories are approved first.`
            );
        }

        website.isVerified = true;
        website.verifiedAt = new Date();
    } else if (status === 'REJECTED' || status === 'PENDING_VERIFICATION' || status === 'SUSPENDED') {
        website.isVerified = false;
    }

    website.status = status;
    if (adminReviewNotes !== undefined) {
        website.adminReviewNotes = adminReviewNotes;
    }

    Object.keys(seoMetrics).forEach((key) => {
        if (seoMetrics[key] !== undefined) {
            website[key] = seoMetrics[key];
        }
    });

    await website.save();

    return website;
};

const getPublicWebsiteDetailsById = async (identifier) => {
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(identifier);
    const query = isObjectId ? { _id: identifier } : { slug: identifier.toLowerCase() };

    const website = await Website.findOne({
        ...query,
        status: 'ACTIVE',
        isVerified: true
    })
        .select('-adminReviewNotes -__v -isVerified -status -verifiedAt -createdAt -updatedAt')
        .populate('sellerId', 'name status isDeleted')
        .lean();

    // Agar website nahi mili ya seller deleted/inactive ho gaya hai
    if (
        !website ||
        !website.sellerId ||
        website.sellerId.isDeleted ||
        website.sellerId.status !== 'ACTIVE'
    ) {
        throw ApiError(404, 'Website not found or currently unavailable');
    }

    // Seller ki sensitive info hata kar clean object return karo
    const { sellerId, ...websiteDetails } = website;

    return {
        ...websiteDetails,
        seller: {
            _id: sellerId._id,
            name: sellerId.name
        }
    };
};

const updateSellerWebsiteById = async (sellerId, identifier, updateData) => {
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(identifier);
    const query = isObjectId ? { _id: identifier } : { slug: identifier.toLowerCase() };

    const website = await Website.findOne({
        ...query,
        sellerId
    });

    if (!website) {
        throw ApiError(404, 'Website listing not found');
    }

    if (website.status === 'SUSPENDED') {
        throw ApiError(403, 'Suspended website listings cannot be edited. Please contact support.');
    }

    let hasPendingCategory = false;

    if (updateData.category && updateData.subCategories) {
        const resolvedCategory = await resolveOrRequestCategoryForWebsite(
            sellerId,
            updateData.category,
            updateData.subCategories
        );
        updateData.category = resolvedCategory.category;
        updateData.subCategories = resolvedCategory.subCategories;
        hasPendingCategory =
            resolvedCategory.categoryApproval.isNewCategoryRequested ||
            resolvedCategory.categoryApproval.hasPendingSubCategories;
    }

    const { isCustomCategory, ...cleanUpdateData } = updateData;
    Object.assign(website, cleanUpdateData);

    // Agar REJECTED listing fix hui ho YA seller ne nayi PENDING custom category/subcategory daali ho -> re-verification ke liye bhejo
    if (website.status === 'REJECTED' || hasPendingCategory) {
        website.status = 'PENDING_VERIFICATION';
        website.isVerified = false;
        website.verifiedAt = null;
        website.adminReviewNotes = null;
    }

    await website.save();

    return website;
};

const getSellerWebsiteDetailsById = async (sellerId, identifier) => {
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(identifier);
    const query = isObjectId ? { _id: identifier } : { slug: identifier.toLowerCase() };

    const website = await Website.findOne({
        ...query,
        sellerId
    })
        .select('-__v')
        .lean();

    if (!website) {
        throw ApiError(404, 'Website listing not found');
    }

    return website;
};

module.exports = {
    getDomainRegistrationHistory,
    addSingleWebsite,
    processBulkCsvUpload,
    getSellerWebsitesList,
    getPublicMarketplaceList,
    getAdminWebsitesList,
    getAdminWebsiteById,
    reviewAndVerifyWebsite,
    getPublicWebsiteDetailsById,
    updateSellerWebsiteById,
    getSellerWebsiteDetailsById
};