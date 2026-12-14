const fs = require('fs');
const csv = require('csv-parser');
const Website = require('../models/website.model');
const WebsiteListing = require('../models/websiteListing.model');
const User = require('../models/user.model');
const Category = require('../models/category.model');
const Country = require('../models/country.model');
const Language = require('../models/language.model');
const ApiError = require('../utils/ApiError');
const { csvWebsiteRowSchema } = require('../validations/website.validation');
const { generateDomainSlug } = require('../utils/slugify');
const {
    uploadOnCloudinary,
    deleteFromCloudinary,
    removeLocalFile
} = require('../utils/cloudinary');

const MAX_CSV_ROWS = 500;
const INHOUSE_CLOUDINARY_FOLDER = 'marketplace_inhouse_websites';

const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const stripUndefinedFields = (obj = {}) => {
    const cleaned = {};
    for (const [key, value] of Object.entries(obj)) {
        if (value !== undefined) {
            cleaned[key] = value;
        }
    }
    return cleaned;
};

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

// Reusable Helper: Format Seller Card for Public Website Detail & Proposals (Respects Privacy Toggles)
const PUBLIC_SELLER_POPULATE_FIELDS =
    'name companyName slug avatar tagline country city responseTime email socialProfiles showEmailPublicly showSocialLinksPublicly status isDeleted';

const formatPublicSellerCard = (sellerDoc) => {
    if (!sellerDoc) return null;

    const showEmail = sellerDoc.showEmailPublicly ?? true;
    const showSocials = sellerDoc.showSocialLinksPublicly ?? true;

    return {
        _id: sellerDoc._id,
        name: sellerDoc.name,
        companyName: sellerDoc.companyName || null,
        slug: sellerDoc.slug || null,
        avatar: sellerDoc.avatar || null,
        tagline: sellerDoc.tagline || null,
        country: sellerDoc.country || null,
        city: sellerDoc.city || null,
        responseTime: sellerDoc.responseTime || 'Within 24 hours',
        email: showEmail ? sellerDoc.email || null : null,
        socialProfiles: showSocials
            ? {
                  linkedin: sellerDoc.socialProfiles?.linkedin || null,
                  facebook: sellerDoc.socialProfiles?.facebook || null,
                  instagram: sellerDoc.socialProfiles?.instagram || null,
                  twitter: sellerDoc.socialProfiles?.twitter || null,
                  youtube: sellerDoc.socialProfiles?.youtube || null
              }
            : null
    };
};

// Reusable Helper: Normalize Primary Website & Secondary Listing into 1 Identical Seller Shape
const PARENT_WEBSITE_INHERIT_FIELDS =
    'domain slug country otherCountries otherCountriesCount categories languages mozDA ahrefsDR semrushAS monthlyTraffic semrushTraffic ahrefsTraffic followedBacklinks noFollowedBacklinks domainAge totalDeals';

const formatSellerUnifiedWebsite = (doc, parentWebsite = null) => {
    const domainSource = parentWebsite || doc;
    if (!domainSource || !domainSource.domain) return null;

    return {
        _id: doc._id,
        websiteId: domainSource._id,
        domain: domainSource.domain,
        slug: domainSource.slug,
        country: domainSource.country,
        otherCountries: Array.isArray(domainSource.otherCountries) ? domainSource.otherCountries : [],
        otherCountriesCount: domainSource.otherCountriesCount ?? 0,
        categories: Array.isArray(domainSource.categories) ? domainSource.categories : [],
        languages: Array.isArray(domainSource.languages) ? domainSource.languages : [],

        // Commercial Details (Always from seller's own record)
        price: doc.price,
        contentWritingPrice: doc.contentWritingPrice ?? 0,
        linkInsertionPrice: doc.linkInsertionPrice ?? null,
        turnaroundDays: doc.turnaroundDays,
        maxLinksAllowed: doc.maxLinksAllowed ?? 2,
        linkType: doc.linkType ?? 'DoFollow',
        samplePostUrl: doc.samplePostUrl ?? null,
        description: doc.description ?? null,

        // Restricted Niche Flags (Always from seller's own record)
        allowAdult: doc.allowAdult ?? false,
        allowGambling: doc.allowGambling ?? false,
        allowCasinoBetting: doc.allowCasinoBetting ?? false,

        // Placement & Ranking Status
        isSponsored: doc.isSponsored ?? false,
        sponsoredOrder: doc.sponsoredOrder ?? null,
        displayOrder: doc.displayOrder ?? null,
        isOfferVisible: doc.isOfferVisible ?? true,
        placementRequest: doc.placementRequest || { requestType: 'NONE', status: 'NONE' },

        // SEO Metrics & Traffic (Inherited from parent website for secondary listings)
        mozDA: domainSource.mozDA ?? null,
        ahrefsDR: domainSource.ahrefsDR ?? null,
        semrushAS: domainSource.semrushAS ?? null,
        monthlyTraffic: domainSource.monthlyTraffic ?? null,
        semrushTraffic: domainSource.semrushTraffic ?? null,
        ahrefsTraffic: domainSource.ahrefsTraffic ?? null,
        followedBacklinks: domainSource.followedBacklinks ?? null,
        noFollowedBacklinks: domainSource.noFollowedBacklinks ?? null,
        domainAge: domainSource.domainAge ?? null,
        totalDeals: domainSource.totalDeals ?? 0,

        // Verification & Status (Always from seller's own record)
        isVerified: doc.isVerified ?? false,
        status: doc.status,
        verifiedAt: doc.verifiedAt ?? null,
        adminReviewNotes: doc.adminReviewNotes ?? null,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt
    };
};

// Reusable Helper: 3-Tier Comparator for Unified Offers
// Tier 1: Sponsored Sellers (sponsoredOrder 1 -> 2 -> 3)
// Tier 2: Top Sellers with manual displayOrder (1 -> 2 -> N)
// Tier 3: Remaining Sellers sorted by creation time ascending (oldest/first registered first)
const compareUnifiedOffers = (a, b) => {
    const aSponsored = Boolean(a.isSponsored && a.sponsoredOrder != null);
    const bSponsored = Boolean(b.isSponsored && b.sponsoredOrder != null);

    if (aSponsored && bSponsored) {
        return Number(a.sponsoredOrder) - Number(b.sponsoredOrder);
    }
    if (aSponsored) return -1;
    if (bSponsored) return 1;

    const aHasOrder = a.displayOrder !== null && a.displayOrder !== undefined;
    const bHasOrder = b.displayOrder !== null && b.displayOrder !== undefined;

    if (aHasOrder && bHasOrder) {
        if (Number(a.displayOrder) !== Number(b.displayOrder)) {
            return Number(a.displayOrder) - Number(b.displayOrder);
        }
        return new Date(a.createdAt) - new Date(b.createdAt);
    }
    if (aHasOrder) return -1;
    if (bHasOrder) return 1;

    return new Date(a.createdAt) - new Date(b.createdAt);
};

// Reusable Helper: Auto-reindex sponsoredOrder (1..3) and displayOrder (1..N) across Website + WebsiteListing for a domain
const normalizeDomainOfferOrders = async (websiteId) => {
    const [masterDoc, listingDocs] = await Promise.all([
        Website.findById(websiteId).select('_id isSponsored sponsoredOrder displayOrder createdAt'),
        WebsiteListing.find({ websiteId }).select('_id isSponsored sponsoredOrder displayOrder createdAt')
    ]);

    if (!masterDoc) return;

    const allDocs = [
        { type: 'WEBSITE', doc: masterDoc },
        ...listingDocs.map((doc) => ({ type: 'LISTING', doc }))
    ];

    // 1. Re-index active sponsored slots sequentially (1, 2, 3) without gaps
    const sponsoredItems = allDocs
        .filter((item) => item.doc.isSponsored)
        .sort(
            (a, b) =>
                (Number(a.doc.sponsoredOrder) || 99) - (Number(b.doc.sponsoredOrder) || 99) ||
                new Date(a.doc.createdAt) - new Date(b.doc.createdAt)
        );

    sponsoredItems.forEach((item, idx) => {
        if (idx < 3) {
            item.doc.isSponsored = true;
            item.doc.sponsoredOrder = idx + 1;
        } else {
            item.doc.isSponsored = false;
            item.doc.sponsoredOrder = null;
        }
    });

    for (const item of allDocs) {
        if (!item.doc.isSponsored && item.doc.sponsoredOrder !== null) {
            item.doc.sponsoredOrder = null;
        }
    }

    // 2. Re-index manual displayOrder sequentially (1, 2, 3...) without gaps
    const orderedItems = allDocs
        .filter((item) => item.doc.displayOrder !== null && item.doc.displayOrder !== undefined)
        .sort(
            (a, b) =>
                Number(a.doc.displayOrder) - Number(b.displayOrder) ||
                new Date(a.doc.createdAt) - new Date(b.doc.createdAt)
        );

    orderedItems.forEach((item, idx) => {
        item.doc.displayOrder = idx + 1;
    });

    await Promise.all([
        masterDoc.save(),
        ...listingDocs.map((doc) => doc.save())
    ]);
};

// Reusable Helper: Apply nested categories + subCategories filter ($elemMatch when both provided)
const applyCategoryAndSubCategoryFilter = (filter, category, subCategory) => {
    const hasCategory = category && category !== 'All';
    const hasSubCategory = subCategory && subCategory !== 'All';

    if (hasCategory && hasSubCategory) {
        filter.categories = {
            $elemMatch: {
                category: { $regex: new RegExp(`^${escapeRegex(category)}$`, 'i') },
                subCategories: { $regex: new RegExp(`^${escapeRegex(subCategory)}$`, 'i') }
            }
        };
    } else if (hasCategory) {
        filter['categories.category'] = { $regex: new RegExp(`^${escapeRegex(category)}$`, 'i') };
    } else if (hasSubCategory) {
        filter['categories.subCategories'] = {
            $regex: new RegExp(`^${escapeRegex(subCategory)}$`, 'i')
        };
    }
};

// MASTER Validator & Splitter for Countries (First item = Primary Country, rest = otherCountries)
const validateAndNormalizeCountries = async (countries = []) => {
    const activeCountryDocs = await Country.find({ isActive: true }).select('name').lean();
    const activeCountryMap = new Map(
        activeCountryDocs.map((doc) => [doc.name.trim().toLowerCase(), doc.name])
    );

    const normalizedCountries = [];
    const invalidCountries = [];

    for (const rawCountry of countries) {
        const key = String(rawCountry).trim().toLowerCase();
        const canonicalName = activeCountryMap.get(key);
        if (canonicalName) {
            if (!normalizedCountries.includes(canonicalName)) {
                normalizedCountries.push(canonicalName);
            }
        } else {
            invalidCountries.push(rawCountry);
        }
    }

    if (invalidCountries.length > 0) {
        const msg = `Invalid or inactive country/countries: ${invalidCountries.join(', ')}`;
        throw ApiError(400, msg, [{ field: 'countries', message: msg }]);
    }

    if (normalizedCountries.length === 0) {
        throw ApiError(400, 'Please select at least 1 active country', [
            { field: 'countries', message: 'Please select at least 1 active country' }
        ]);
    }

    const primaryCountry = normalizedCountries[0];
    const otherCountries = normalizedCountries.slice(1);

    return {
        country: primaryCountry,
        otherCountries,
        otherCountriesCount: otherCountries.length
    };
};

// MASTER Validator for Languages
const validateAndNormalizeLanguages = async (languages = []) => {
    const activeLanguageDocs = await Language.find({ isActive: true }).select('name').lean();
    const activeLanguageMap = new Map(
        activeLanguageDocs.map((doc) => [doc.name.trim().toLowerCase(), doc.name])
    );

    const normalizedLanguages = [];
    const invalidLanguages = [];

    for (const rawLang of languages) {
        const key = String(rawLang).trim().toLowerCase();
        const canonicalName = activeLanguageMap.get(key);
        if (canonicalName) {
            if (!normalizedLanguages.includes(canonicalName)) {
                normalizedLanguages.push(canonicalName);
            }
        } else {
            invalidLanguages.push(rawLang);
        }
    }

    if (invalidLanguages.length > 0) {
        const msg = `Invalid or inactive language(s): ${invalidLanguages.join(', ')}`;
        throw ApiError(400, msg, [{ field: 'languages', message: msg }]);
    }

    if (normalizedLanguages.length === 0) {
        throw ApiError(400, 'Please select at least 1 active language', [
            { field: 'languages', message: 'Please select at least 1 active language' }
        ]);
    }

    return normalizedLanguages;
};

// STRICT Single-Group Validator (Category required, SubCategories optional)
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
            { field: 'categories', message: `Category '${categoryName}' is invalid or not approved yet.` }
        ]);
    }

    const approvedSubMap = new Map(
        (categoryDoc.subCategories || [])
            .filter((sub) => sub.status === 'APPROVED' && sub.isActive === true)
            .map((sub) => [sub.name.trim().toLowerCase(), sub.name])
    );

    const normalizedSubCategories = [];
    const invalidSubCategories = [];

    for (const subName of subCategories || []) {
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
        throw ApiError(400, msg, [{ field: 'categories', message: msg }]);
    }

    return {
        category: categoryDoc.name,
        subCategories: normalizedSubCategories
    };
};

// STRICT Multi-Group Validator (Used for Admin In-House & Admin Website Activation Guard)
const validateAndNormalizeCategoryGroups = async (categoryGroups = []) => {
    const normalizedGroups = [];

    for (const group of categoryGroups) {
        const validated = await validateAndNormalizeCategoryData(
            group.category,
            group.subCategories
        );
        normalizedGroups.push(validated);
    }

    return normalizedGroups;
};

// SMART Single-Group Resolver (Seller Approved OR Custom Category/SubCategories; SubCategories optional)
const resolveOrRequestCategoryForWebsite = async (sellerId, categoryName, subCategories = []) => {
    const cleanCatName = String(categoryName || '').trim();
    const safeSubCategories = Array.isArray(subCategories) ? subCategories : [];

    const existingCategory = await Category.findOne({
        name: { $regex: new RegExp(`^${escapeRegex(cleanCatName)}$`, 'i') }
    });

    if (existingCategory) {
        if (existingCategory.status === 'REJECTED') {
            throw ApiError(
                400,
                `Category '${existingCategory.name}' was rejected by admin. Please choose another or request a different category.`,
                [{ field: 'categories', message: `Category '${existingCategory.name}' was rejected by admin.` }]
            );
        }

        if (existingCategory.status === 'APPROVED' && !existingCategory.isActive) {
            throw ApiError(400, `Category '${existingCategory.name}' is currently inactive.`, [
                { field: 'categories', message: `Category '${existingCategory.name}' is currently inactive.` }
            ]);
        }

        const existingSubMap = new Map(
            (existingCategory.subCategories || []).map((sub) => [sub.name.trim().toLowerCase(), sub])
        );

        const normalizedSubCategories = [];
        const newPendingSubsToPush = [];
        let hasPendingSubCategories = existingCategory.status === 'PENDING';

        for (const rawSub of safeSubCategories) {
            const cleanSub = String(rawSub).trim();
            const key = cleanSub.toLowerCase();
            const matchedSub = existingSubMap.get(key);

            if (matchedSub) {
                if (matchedSub.status === 'REJECTED') {
                    throw ApiError(
                        400,
                        `Subcategory '${matchedSub.name}' under '${existingCategory.name}' was rejected by admin.`,
                        [{ field: 'categories', message: `Subcategory '${matchedSub.name}' under '${existingCategory.name}' was rejected by admin.` }]
                    );
                }
                if (matchedSub.status === 'APPROVED' && !matchedSub.isActive) {
                    throw ApiError(
                        400,
                        `Subcategory '${matchedSub.name}' under '${existingCategory.name}' is currently inactive.`,
                        [{ field: 'categories', message: `Subcategory '${matchedSub.name}' under '${existingCategory.name}' is currently inactive.` }]
                    );
                }
                if (matchedSub.status === 'PENDING') {
                    hasPendingSubCategories = true;
                }
                if (!normalizedSubCategories.includes(matchedSub.name)) {
                    normalizedSubCategories.push(matchedSub.name);
                }
            } else {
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

    const slug = await generateUniqueCategorySlug(cleanCatName);
    const cleanedSubNames = [...new Set(safeSubCategories.map((s) => String(s).trim()).filter(Boolean))];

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
            hasPendingSubCategories: cleanedSubNames.length > 0,
            categoryStatus: 'PENDING',
            newlyRequestedSubCategories: cleanedSubNames
        }
    };
};

// SMART Multi-Group Resolver (Iterates every { category, subCategories } group submitted by Seller)
const resolveOrRequestCategoryGroupsForWebsite = async (sellerId, categoryGroups = []) => {
    const resolvedCategories = [];
    const approvalDetails = [];
    let isNewCategoryRequested = false;
    let hasPendingSubCategories = false;

    for (const group of categoryGroups) {
        const result = await resolveOrRequestCategoryForWebsite(
            sellerId,
            group.category,
            group.subCategories
        );

        resolvedCategories.push({
            category: result.category,
            subCategories: result.subCategories
        });

        approvalDetails.push({
            category: result.category,
            ...result.categoryApproval
        });

        if (result.categoryApproval.isNewCategoryRequested) {
            isNewCategoryRequested = true;
        }
        if (result.categoryApproval.hasPendingSubCategories) {
            hasPendingSubCategories = true;
        }
    }

    return {
        categories: resolvedCategories,
        categoryApproval: {
            isNewCategoryRequested,
            hasPendingSubCategories,
            details: approvalDetails
        }
    };
};

const getDomainRegistrationHistory = async (domain) => {
    const masterWebsite = await Website.findOne({ domain })
        .select('_id domain slug categories mozDA ahrefsDR createdAt price isVerified status')
        .lean();

    if (!masterWebsite) {
        return {
            domain,
            isAlreadyListed: false,
            canSubmitFullForm: true,
            canSubmitListing: false,
            alreadyRegisteredCount: 0,
            existingWebsite: null,
            history: []
        };
    }

    const competingListings = await WebsiteListing.find({ websiteId: masterWebsite._id })
        .select('createdAt price isVerified status')
        .sort({ createdAt: 1 })
        .lean();

    const history = [
        {
            position: 1,
            type: 'PRIMARY_WEBSITE',
            registeredAt: masterWebsite.createdAt,
            price: masterWebsite.price,
            isVerified: masterWebsite.isVerified
        },
        ...competingListings.map((item, idx) => ({
            position: idx + 2,
            type: 'COMPETING_LISTING',
            registeredAt: item.createdAt,
            price: item.price,
            isVerified: item.isVerified
        }))
    ];

    return {
        domain,
        isAlreadyListed: true,
        canSubmitFullForm: false,
        canSubmitListing: masterWebsite.status !== 'REJECTED' && masterWebsite.status !== 'SUSPENDED',
        alreadyRegisteredCount: history.length,
        existingWebsite: {
            _id: masterWebsite._id,
            domain: masterWebsite.domain,
            slug: masterWebsite.slug,
            categories: masterWebsite.categories,
            mozDA: masterWebsite.mozDA,
            ahrefsDR: masterWebsite.ahrefsDR,
            status: masterWebsite.status,
            isVerified: masterWebsite.isVerified
        },
        history
    };
};

const addSingleWebsite = async (sellerId, validatedData) => {
    const { domain } = validatedData;

    const existingMasterWebsite = await Website.findOne({ domain })
        .select('sellerId domain slug status')
        .lean();

    if (existingMasterWebsite) {
        if (String(existingMasterWebsite.sellerId) === String(sellerId)) {
            throw ApiError(409, `You have already registered this domain '${domain}'.`, [
                { field: 'domain', message: `You have already registered this domain '${domain}'.` }
            ]);
        }

        throw ApiError(
            409,
            `This domain '${domain}' is already registered on the marketplace. Please submit a competing listing offer instead.`,
            [
                {
                    field: 'domain',
                    message: `Domain '${domain}' already exists (slug: ${existingMasterWebsite.slug}). Submit a competing listing offer instead.`
                }
            ]
        );
    }

    const [resolvedCountries, normalizedLanguages, resolvedCategoryGroups] = await Promise.all([
        validateAndNormalizeCountries(validatedData.countries),
        validateAndNormalizeLanguages(validatedData.languages),
        resolveOrRequestCategoryGroupsForWebsite(sellerId, validatedData.categories)
    ]);

    const slug = await generateDomainSlug(Website, domain);

    const newWebsite = await Website.create({
        sellerId,
        domain: validatedData.domain,
        slug,
        country: resolvedCountries.country,
        otherCountries: resolvedCountries.otherCountries,
        otherCountriesCount: resolvedCountries.otherCountriesCount,
        categories: resolvedCategoryGroups.categories,
        languages: normalizedLanguages,

        price: validatedData.price,
        contentWritingPrice: validatedData.contentWritingPrice ?? 0,
        linkInsertionPrice: validatedData.linkInsertionPrice ?? null,
        turnaroundDays: validatedData.turnaroundDays,
        maxLinksAllowed: validatedData.maxLinksAllowed ?? 2,
        linkType: validatedData.linkType ?? 'DoFollow',
        samplePostUrl: validatedData.samplePostUrl ?? null,
        description: validatedData.description ?? null,

        allowAdult: validatedData.allowAdult ?? false,
        allowGambling: validatedData.allowGambling ?? false,
        allowCasinoBetting: validatedData.allowCasinoBetting ?? false,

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
        categoryApproval: resolvedCategoryGroups.categoryApproval,
        domainStats: {
            alreadyRegisteredCount: 0,
            message: 'Congratulations! You are the first seller to register this domain.'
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

                const legacyCategory = rawRow.category ?? rawRow.Category;
                const legacySubCategories = rawRow.subCategories ?? rawRow.SubCategories;
                let categoriesInput = rawRow.categories ?? rawRow.Categories;
                if (!categoriesInput && legacyCategory) {
                    const subsComma = legacySubCategories
                        ? String(legacySubCategories)
                              .split(/[|,]/)
                              .map((s) => s.trim())
                              .filter(Boolean)
                              .join(',')
                        : '';
                    categoriesInput = subsComma
                        ? `${String(legacyCategory).trim()}:${subsComma}`
                        : String(legacyCategory).trim();
                }

                const mappedInput = {
                    domain: rawRow.domain ?? rawRow.Domain,
                    countries: rawRow.countries ?? rawRow.Countries ?? rawRow.country ?? rawRow.Country,
                    categories: categoriesInput,
                    price: rawRow.price ?? rawRow.Price,
                    contentWritingPrice: rawRow.contentWritingPrice ?? rawRow.ContentWritingPrice,
                    linkInsertionPrice: rawRow.linkInsertionPrice ?? rawRow.LinkInsertionPrice,
                    turnaroundDays: rawRow.turnaroundDays ?? rawRow.TurnaroundDays,
                    maxLinksAllowed: rawRow.maxLinksAllowed ?? rawRow.MaxLinksAllowed,
                    linkType: rawRow.linkType ?? rawRow.LinkType,
                    languages: rawRow.languages ?? rawRow.Languages ?? rawRow.language ?? rawRow.Language,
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
                    samplePostUrl: rawRow.samplePostUrl ?? rawRow.SamplePostUrl,
                    description: rawRow.description ?? rawRow.Description,
                    allowAdult: rawRow.allowAdult ?? rawRow.AllowAdult,
                    allowGambling: rawRow.allowGambling ?? rawRow.AllowGambling,
                    allowCasinoBetting: rawRow.allowCasinoBetting ?? rawRow.AllowCasinoBetting
                };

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
                        newWebsitesInserted: 0,
                        competingListingsInserted: 0,
                        failedOrSkipped: parsingErrors.length,
                        errors: parsingErrors
                    });
                }

                try {
                    const domainList = rows.map((r) => r.domain);

                    const [existingMasterDocs, approvedCategories, activeCountries, activeLanguages] =
                        await Promise.all([
                            Website.find({
                                domain: { $in: domainList }
                            })
                                .select('_id domain slug sellerId status')
                                .lean(),
                            Category.find({
                                status: 'APPROVED',
                                isActive: true
                            })
                                .select('name subCategories')
                                .lean(),
                            Country.find({ isActive: true }).select('name').lean(),
                            Language.find({ isActive: true }).select('name').lean()
                        ]);

                    const existingMasterWebsiteIds = existingMasterDocs.map((w) => w._id);
                    const sellerExistingListings =
                        existingMasterWebsiteIds.length > 0
                            ? await WebsiteListing.find({
                                  sellerId,
                                  websiteId: { $in: existingMasterWebsiteIds }
                              })
                                  .select('websiteId')
                                  .lean()
                            : [];

                    const sellerExistingListingWebsiteIdSet = new Set(
                        sellerExistingListings.map((l) => String(l.websiteId))
                    );

                    const existingMasterByDomainMap = new Map(
                        existingMasterDocs.map((w) => [w.domain, w])
                    );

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

                    const activeCountryMap = new Map(
                        activeCountries.map((doc) => [doc.name.trim().toLowerCase(), doc.name])
                    );
                    const activeLanguageMap = new Map(
                        activeLanguages.map((doc) => [doc.name.trim().toLowerCase(), doc.name])
                    );

                    const validNewWebsites = [];
                    const validCompetingListings = [];
                    const seenInCurrentBatch = new Set();
                    const reservedSlugs = new Set(existingMasterDocs.map((w) => w.slug));

                    for (const row of rows) {
                        const { _rowNumber, countries: rawCountries, ...cleanRowData } = row;
                        const rowErrors = {};

                        if (seenInCurrentBatch.has(cleanRowData.domain)) {
                            rowErrors.domain = 'Duplicate domain entry inside the same CSV file.';
                            parsingErrors.push({
                                row: _rowNumber,
                                domain: cleanRowData.domain,
                                errors: rowErrors
                            });
                            continue;
                        }

                        const existingMaster = existingMasterByDomainMap.get(cleanRowData.domain);

                        if (existingMaster) {
                            if (String(existingMaster.sellerId) === String(sellerId)) {
                                parsingErrors.push({
                                    row: _rowNumber,
                                    domain: cleanRowData.domain,
                                    errors: {
                                        domain: 'You have already registered this domain/website.'
                                    }
                                });
                                continue;
                            }

                            if (sellerExistingListingWebsiteIdSet.has(String(existingMaster._id))) {
                                parsingErrors.push({
                                    row: _rowNumber,
                                    domain: cleanRowData.domain,
                                    errors: {
                                        domain: 'You have already submitted a competing listing for this website.'
                                    }
                                });
                                continue;
                            }

                            if (existingMaster.status === 'REJECTED' || existingMaster.status === 'SUSPENDED') {
                                parsingErrors.push({
                                    row: _rowNumber,
                                    domain: cleanRowData.domain,
                                    errors: {
                                        domain: `Cannot submit a competing listing because '${cleanRowData.domain}' is currently ${existingMaster.status.toLowerCase()}.`
                                    }
                                });
                                continue;
                            }

                            seenInCurrentBatch.add(cleanRowData.domain);
                            validCompetingListings.push({
                                websiteId: existingMaster._id,
                                sellerId,
                                price: cleanRowData.price,
                                contentWritingPrice: cleanRowData.contentWritingPrice ?? 0,
                                linkInsertionPrice: cleanRowData.linkInsertionPrice ?? null,
                                turnaroundDays: cleanRowData.turnaroundDays ?? 3,
                                maxLinksAllowed: cleanRowData.maxLinksAllowed ?? 2,
                                linkType: cleanRowData.linkType ?? 'DoFollow',
                                samplePostUrl: cleanRowData.samplePostUrl ?? null,
                                description: cleanRowData.description ?? null,
                                allowAdult: cleanRowData.allowAdult ?? false,
                                allowGambling: cleanRowData.allowGambling ?? false,
                                allowCasinoBetting: cleanRowData.allowCasinoBetting ?? false,
                                isVerified: false,
                                status: 'PENDING_VERIFICATION'
                            });
                            continue;
                        }

                        const normalizedCountries = [];
                        const invalidCountries = [];
                        for (const cName of rawCountries) {
                            const matchedCountry = activeCountryMap.get(cName.trim().toLowerCase());
                            if (matchedCountry) {
                                if (!normalizedCountries.includes(matchedCountry)) {
                                    normalizedCountries.push(matchedCountry);
                                }
                            } else {
                                invalidCountries.push(cName);
                            }
                        }

                        if (invalidCountries.length > 0) {
                            rowErrors.countries = `Invalid or inactive country/countries: ${invalidCountries.join(', ')}`;
                        } else {
                            cleanRowData.country = normalizedCountries[0];
                            cleanRowData.otherCountries = normalizedCountries.slice(1);
                            cleanRowData.otherCountriesCount = cleanRowData.otherCountries.length;
                        }

                        const normalizedLanguages = [];
                        const invalidLanguages = [];
                        for (const lName of cleanRowData.languages) {
                            const matchedLanguage = activeLanguageMap.get(lName.trim().toLowerCase());
                            if (matchedLanguage) {
                                if (!normalizedLanguages.includes(matchedLanguage)) {
                                    normalizedLanguages.push(matchedLanguage);
                                }
                            } else {
                                invalidLanguages.push(lName);
                            }
                        }

                        if (invalidLanguages.length > 0) {
                            rowErrors.languages = `Invalid or inactive language(s): ${invalidLanguages.join(', ')}`;
                        } else {
                            cleanRowData.languages = normalizedLanguages;
                        }

                        const normalizedCategoryGroups = [];
                        const categoryErrorMessages = [];

                        for (const group of cleanRowData.categories) {
                            const catEntry = approvedCategoryMap.get(group.category.trim().toLowerCase());
                            if (!catEntry) {
                                categoryErrorMessages.push(
                                    `Category '${group.category}' is invalid or not approved`
                                );
                                continue;
                            }

                            const normalizedSubs = [];
                            const invalidSubs = [];
                            for (const subName of group.subCategories || []) {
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
                                categoryErrorMessages.push(
                                    `Invalid or unapproved subcategories for '${catEntry.name}': ${invalidSubs.join(', ')}`
                                );
                            } else {
                                normalizedCategoryGroups.push({
                                    category: catEntry.name,
                                    subCategories: normalizedSubs
                                });
                            }
                        }

                        if (categoryErrorMessages.length > 0) {
                            rowErrors.categories = categoryErrorMessages.join(' | ');
                        } else {
                            cleanRowData.categories = normalizedCategoryGroups;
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
                            validNewWebsites.push(cleanRowData);
                        }
                    }

                    let newWebsitesInserted = 0;
                    let competingListingsInserted = 0;

                    if (validNewWebsites.length > 0) {
                        const websiteRes = await Website.insertMany(validNewWebsites, { ordered: false });
                        newWebsitesInserted = websiteRes.length;
                    }

                    if (validCompetingListings.length > 0) {
                        const listingRes = await WebsiteListing.insertMany(validCompetingListings, {
                            ordered: false
                        });
                        competingListingsInserted = listingRes.length;
                    }

                    return resolve({
                        totalRowsInCsv: rowNumber - 1,
                        successfullyInserted: newWebsitesInserted + competingListingsInserted,
                        newWebsitesInserted,
                        competingListingsInserted,
                        failedOrSkipped: parsingErrors.length,
                        errors: parsingErrors
                    });
                } catch (dbErr) {
                    return resolve({
                        totalRowsInCsv: rowNumber - 1,
                        successfullyInserted: dbErr.result?.nInserted || 0,
                        newWebsitesInserted: 0,
                        competingListingsInserted: 0,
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

// Unified Seller Websites List (Merges seller's primary websites & secondary listings into 1 identical list)
const getSellerWebsitesList = async (
    sellerId,
    { page = 1, limit = 10, status, category, subCategory, country, language, search }
) => {
    const baseFilter = { sellerId };
    if (status) baseFilter.status = status;

    const [primaryDocs, secondaryDocs] = await Promise.all([
        Website.find(baseFilter)
            .select('-isInhouse -showOnLandingPage -thumbnail -__v')
            .lean(),
        WebsiteListing.find(baseFilter)
            .select('-__v')
            .lean()
    ]);

    const parentIds = secondaryDocs.map((doc) => doc.websiteId).filter(Boolean);
    const parentWebsites =
        parentIds.length > 0
            ? await Website.find({ _id: { $in: parentIds } })
                  .select(PARENT_WEBSITE_INHERIT_FIELDS)
                  .lean()
            : [];

    const parentWebsiteMap = new Map(
        parentWebsites.map((site) => [String(site._id), site])
    );

    let unifiedList = [
        ...primaryDocs.map((doc) => formatSellerUnifiedWebsite(doc)),
        ...secondaryDocs.map((doc) =>
            formatSellerUnifiedWebsite(doc, parentWebsiteMap.get(String(doc.websiteId)) || null)
        )
    ].filter(Boolean);

    const hasCategory = category && category !== 'All';
    const hasSubCategory = subCategory && subCategory !== 'All';
    if (hasCategory || hasSubCategory) {
        const catLower = hasCategory ? String(category).trim().toLowerCase() : null;
        const subLower = hasSubCategory ? String(subCategory).trim().toLowerCase() : null;

        unifiedList = unifiedList.filter((item) =>
            (item.categories || []).some((group) => {
                const catMatch = !catLower || String(group.category).trim().toLowerCase() === catLower;
                const subMatch =
                    !subLower ||
                    (group.subCategories || []).some(
                        (s) => String(s).trim().toLowerCase() === subLower
                    );
                return catMatch && subMatch;
            })
        );
    }

    if (country) {
        const countryLower = String(country).trim().toLowerCase();
        unifiedList = unifiedList.filter((item) => {
            const primaryMatch = String(item.country || '').trim().toLowerCase() === countryLower;
            const otherMatch = (item.otherCountries || []).some(
                (c) => String(c).trim().toLowerCase() === countryLower
            );
            return primaryMatch || otherMatch;
        });
    }

    if (language) {
        const langLower = String(language).trim().toLowerCase();
        unifiedList = unifiedList.filter((item) =>
            (item.languages || []).some((l) => String(l).trim().toLowerCase() === langLower)
        );
    }

    if (search) {
        const searchLower = String(search).trim().toLowerCase();
        unifiedList = unifiedList.filter((item) =>
            String(item.domain || '').toLowerCase().includes(searchLower)
        );
    }

    unifiedList.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const numericPage = Math.max(1, Number(page) || 1);
    const numericLimit = Math.max(1, Number(limit) || 10);
    const total = unifiedList.length;
    const skip = (numericPage - 1) * numericLimit;
    const paginatedWebsites = unifiedList.slice(skip, skip + numericLimit);

    return {
        websites: paginatedWebsites,
        pagination: {
            total,
            page: numericPage,
            limit: numericLimit,
            totalPages: Math.ceil(total / numericLimit)
        }
    };
};

// Public Marketplace (Includes both Seller & Admin In-House websites, EXCLUDES thumbnail image)
const getPublicMarketplaceList = async ({
    page = 1,
    limit = 10,
    category,
    subCategory,
    country,
    language,
    isInhouse,
    showOnLandingPage,
    allowAdult,
    allowGambling,
    allowCasinoBetting,
    search
}) => {
    const activeOwnerIds = await User.find({
        role: { $in: ['SELLER', 'ADMIN'] },
        status: 'ACTIVE',
        isDeleted: { $ne: true }
    }).distinct('_id');

    const filter = {
        sellerId: { $in: activeOwnerIds },
        status: 'ACTIVE',
        isVerified: true
    };

    applyCategoryAndSubCategoryFilter(filter, category, subCategory);
    if (country) {
        const countryRegex = { $regex: new RegExp(`^${escapeRegex(country)}$`, 'i') };
        filter.$or = [{ country: countryRegex }, { otherCountries: countryRegex }];
    }
    if (language) {
        filter.languages = { $regex: new RegExp(`^${escapeRegex(language)}$`, 'i') };
    }
    if (typeof isInhouse === 'boolean') {
        filter.isInhouse = isInhouse;
    }
    if (typeof showOnLandingPage === 'boolean') {
        filter.showOnLandingPage = showOnLandingPage;
    }
    if (typeof allowAdult === 'boolean') {
        filter.allowAdult = allowAdult;
    }
    if (typeof allowGambling === 'boolean') {
        filter.allowGambling = allowGambling;
    }
    if (typeof allowCasinoBetting === 'boolean') {
        filter.allowCasinoBetting = allowCasinoBetting;
    }
    if (search) {
        filter.domain = { $regex: escapeRegex(search), $options: 'i' };
    }

    const skip = (page - 1) * limit;

    const [websites, total] = await Promise.all([
        Website.find(filter)
            .select(
                '-sellerId -thumbnail -showOnLandingPage -isVerified -status -verifiedAt -adminReviewNotes -createdAt -updatedAt -__v'
            )
            .sort({ totalDeals: -1, ahrefsDR: -1, createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        Website.countDocuments(filter)
    ]);

    const websiteIds = websites.map((w) => w._id);
    const activeListingsStats =
        websiteIds.length > 0
            ? await WebsiteListing.aggregate([
                  {
                      $match: {
                          websiteId: { $in: websiteIds },
                          sellerId: { $in: activeOwnerIds },
                          status: 'ACTIVE',
                          isVerified: true
                      }
                  },
                  {
                      $group: {
                          _id: '$websiteId',
                          competingListingsCount: { $sum: 1 },
                          lowestCompetingPrice: { $min: '$price' }
                      }
                  }
              ])
            : [];

    const statsByWebsiteId = new Map(
        activeListingsStats.map((stat) => [String(stat._id), stat])
    );

    const enrichedWebsites = websites.map((site) => {
        const stat = statsByWebsiteId.get(String(site._id));
        const competingListingsCount = stat ? stat.competingListingsCount : 0;
        const startingPrice = stat
            ? Math.min(site.price, stat.lowestCompetingPrice)
            : site.price;

        return {
            ...site,
            competingListingsCount,
            totalSellersCount: 1 + competingListingsCount,
            startingPrice
        };
    });

    return {
        websites: enrichedWebsites,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
        }
    };
};

// Public In-House Websites (Includes thumbnail image + supports ?showOnLandingPage=true filter)
const getPublicInhouseWebsitesList = async ({
    page = 1,
    limit = 10,
    category,
    subCategory,
    country,
    language,
    showOnLandingPage,
    allowAdult,
    allowGambling,
    allowCasinoBetting,
    search
}) => {
    const activeOwnerIds = await User.find({
        role: { $in: ['SELLER', 'ADMIN'] },
        status: 'ACTIVE',
        isDeleted: { $ne: true }
    }).distinct('_id');

    const filter = {
        sellerId: { $in: activeOwnerIds },
        isInhouse: true,
        status: 'ACTIVE',
        isVerified: true
    };

    if (typeof showOnLandingPage === 'boolean') {
        filter.showOnLandingPage = showOnLandingPage;
    }
    applyCategoryAndSubCategoryFilter(filter, category, subCategory);
    if (country) {
        const countryRegex = { $regex: new RegExp(`^${escapeRegex(country)}$`, 'i') };
        filter.$or = [{ country: countryRegex }, { otherCountries: countryRegex }];
    }
    if (language) {
        filter.languages = { $regex: new RegExp(`^${escapeRegex(language)}$`, 'i') };
    }
    if (typeof allowAdult === 'boolean') {
        filter.allowAdult = allowAdult;
    }
    if (typeof allowGambling === 'boolean') {
        filter.allowGambling = allowGambling;
    }
    if (typeof allowCasinoBetting === 'boolean') {
        filter.allowCasinoBetting = allowCasinoBetting;
    }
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

const getAdminWebsitesList = async ({
    page = 1,
    limit = 10,
    status,
    sellerId,
    category,
    subCategory,
    country,
    language,
    isInhouse,
    showOnLandingPage,
    allowAdult,
    allowGambling,
    allowCasinoBetting,
    search
}) => {
    const filter = {};

    if (status) filter.status = status;
    if (sellerId) filter.sellerId = sellerId;
    applyCategoryAndSubCategoryFilter(filter, category, subCategory);
    if (country) {
        const countryRegex = { $regex: new RegExp(`^${escapeRegex(country)}$`, 'i') };
        filter.$or = [{ country: countryRegex }, { otherCountries: countryRegex }];
    }
    if (language) {
        filter.languages = { $regex: new RegExp(`^${escapeRegex(language)}$`, 'i') };
    }
    if (typeof isInhouse === 'boolean') {
        filter.isInhouse = isInhouse;
    }
    if (typeof showOnLandingPage === 'boolean') {
        filter.showOnLandingPage = showOnLandingPage;
    }
    if (typeof allowAdult === 'boolean') {
        filter.allowAdult = allowAdult;
    }
    if (typeof allowGambling === 'boolean') {
        filter.allowGambling = allowGambling;
    }
    if (typeof allowCasinoBetting === 'boolean') {
        filter.allowCasinoBetting = allowCasinoBetting;
    }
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

    const { status, adminReviewNotes, categories, ...seoMetrics } = reviewData;
    const wasSponsored = Boolean(website.isSponsored);

    if (categories) {
        website.categories = await validateAndNormalizeCategoryGroups(categories);
    }

    if (status === 'ACTIVE') {
        try {
            website.categories = await validateAndNormalizeCategoryGroups(website.categories);
        } catch (err) {
            throw ApiError(
                400,
                'Cannot activate website until all its categories and subcategories are approved first.'
            );
        }

        website.isVerified = true;
        website.verifiedAt = new Date();
    } else if (status === 'REJECTED' || status === 'PENDING_VERIFICATION' || status === 'SUSPENDED') {
        website.isVerified = false;
        website.isSponsored = false;
        website.sponsoredOrder = null;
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

    if (wasSponsored && status !== 'ACTIVE') {
        await normalizeDomainOfferOrders(website._id);
    }

    return website;
};

// Public Website Details + Right-Side Sponsored (Max 3) + Left-Side Paginated Top Sellers (3-Tier Sorted)
const getPublicWebsiteDetailsById = async (identifier, { page = 1, limit = 10 } = {}) => {
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(identifier);
    const query = isObjectId ? { _id: identifier } : { slug: identifier.toLowerCase() };

    const website = await Website.findOne({
        ...query,
        status: 'ACTIVE',
        isVerified: true
    })
        .select(
            '-thumbnail -showOnLandingPage -adminReviewNotes -__v -isVerified -status -verifiedAt -updatedAt'
        )
        .populate('sellerId', PUBLIC_SELLER_POPULATE_FIELDS)
        .lean();

    if (!website) {
        throw ApiError(404, 'Website not found or currently unavailable');
    }

    const rawCompetingListings = await WebsiteListing.find({
        websiteId: website._id,
        status: 'ACTIVE',
        isVerified: true
    })
        .select('-adminReviewNotes -__v -isVerified -status -verifiedAt -updatedAt')
        .populate('sellerId', PUBLIC_SELLER_POPULATE_FIELDS)
        .lean();

    const unifiedOffers = [];

    // 1. First Seller Offer (from Website document) — included only if seller is active & offer is visible
    if (
        website.sellerId &&
        !website.sellerId.isDeleted &&
        website.sellerId.status === 'ACTIVE' &&
        website.isOfferVisible !== false
    ) {
        unifiedOffers.push({
            _id: website._id,
            websiteId: website._id,
            listingId: null,
            offerSource: 'WEBSITE',
            price: website.price,
            contentWritingPrice: website.contentWritingPrice ?? 0,
            linkInsertionPrice: website.linkInsertionPrice ?? null,
            turnaroundDays: website.turnaroundDays,
            maxLinksAllowed: website.maxLinksAllowed ?? 2,
            linkType: website.linkType ?? 'DoFollow',
            samplePostUrl: website.samplePostUrl ?? null,
            description: website.description ?? null,
            allowAdult: website.allowAdult ?? false,
            allowGambling: website.allowGambling ?? false,
            allowCasinoBetting: website.allowCasinoBetting ?? false,
            isSponsored: Boolean(website.isSponsored),
            sponsoredOrder: website.isSponsored ? website.sponsoredOrder ?? null : null,
            displayOrder: website.displayOrder ?? null,
            createdAt: website.createdAt,
            seller: formatPublicSellerCard(website.sellerId)
        });
    }

    // 2. Competing Sellers Offers (from WebsiteListing documents)
    for (const item of rawCompetingListings) {
        if (
            !item.sellerId ||
            item.sellerId.isDeleted ||
            item.sellerId.status !== 'ACTIVE' ||
            item.isOfferVisible === false
        ) {
            continue;
        }

        unifiedOffers.push({
            _id: item._id,
            websiteId: website._id,
            listingId: item._id,
            offerSource: 'LISTING',
            price: item.price,
            contentWritingPrice: item.contentWritingPrice ?? 0,
            linkInsertionPrice: item.linkInsertionPrice ?? null,
            turnaroundDays: item.turnaroundDays,
            maxLinksAllowed: item.maxLinksAllowed ?? 2,
            linkType: item.linkType ?? 'DoFollow',
            samplePostUrl: item.samplePostUrl ?? null,
            description: item.description ?? null,
            allowAdult: item.allowAdult ?? false,
            allowGambling: item.allowGambling ?? false,
            allowCasinoBetting: item.allowCasinoBetting ?? false,
            isSponsored: Boolean(item.isSponsored),
            sponsoredOrder: item.isSponsored ? item.sponsoredOrder ?? null : null,
            displayOrder: item.displayOrder ?? null,
            createdAt: item.createdAt,
            seller: formatPublicSellerCard(item.sellerId)
        });
    }

    if (unifiedOffers.length === 0) {
        throw ApiError(404, 'Website not found or currently unavailable');
    }

    // Sort all offers using exact 3-tier priority (Sponsored 1..3 -> Display Order 1..N -> Creation Time ASC)
    unifiedOffers.sort(compareUnifiedOffers);

    // Right-Side Sponsored Sellers (Max 3 boxes, ordered 1 -> 2 -> 3)
    const sponsoredSellers = unifiedOffers
        .filter((offer) => offer.isSponsored && offer.sponsoredOrder != null)
        .slice(0, 3);

    // Default Active Offer for Top Header Pricing & Fallback Right Box:
    // Priority: Sponsor 1 -> Top Sellers #1 -> First/Oldest Seller
    const defaultSelectedOffer =
        sponsoredSellers.length > 0 ? sponsoredSellers[0] : unifiedOffers[0];

    const allPrices = unifiedOffers.map((offer) => Number(offer.price));
    const startingPrice = Math.min(...allPrices);

    // Left-Side "Top Sellers" Paginated List (Sponsored at top -> Display Order -> Creation Time)
    const numericPage = Math.max(1, Number(page) || 1);
    const numericLimit = Math.max(1, Number(limit) || 10);
    const totalOffers = unifiedOffers.length;
    const skip = (numericPage - 1) * numericLimit;
    const paginatedTopSellers = unifiedOffers.slice(skip, skip + numericLimit);

    const {
        sellerId,
        isSponsored,
        sponsoredOrder,
        displayOrder,
        isOfferVisible,
        placementRequest,
        createdAt,
        ...domainBaseDetails
    } = website;

    return {
        ...domainBaseDetails,
        // Active headline pricing dynamically reflects Sponsor 1 (or Top Sellers #1 / initial seller if 0 sponsors)
        price: defaultSelectedOffer.price,
        contentWritingPrice: defaultSelectedOffer.contentWritingPrice,
        linkInsertionPrice: defaultSelectedOffer.linkInsertionPrice,
        turnaroundDays: defaultSelectedOffer.turnaroundDays,
        maxLinksAllowed: defaultSelectedOffer.maxLinksAllowed,
        linkType: defaultSelectedOffer.linkType,
        samplePostUrl: defaultSelectedOffer.samplePostUrl,
        description: defaultSelectedOffer.description,
        allowAdult: defaultSelectedOffer.allowAdult,
        allowGambling: defaultSelectedOffer.allowGambling,
        allowCasinoBetting: defaultSelectedOffer.allowCasinoBetting,

        // Default featured offer + Right-side Sponsored slots (Max 3)
        defaultSelectedOffer,
        sponsoredSellers,
        sponsoredCount: sponsoredSellers.length,

        // Marketplace stats
        totalSellersCount: totalOffers,
        startingPrice,

        // Left-side Paginated "Top Sellers" list
        topSellers: {
            items: paginatedTopSellers,
            pagination: {
                total: totalOffers,
                page: numericPage,
                limit: numericLimit,
                totalPages: Math.ceil(totalOffers / numericLimit)
            }
        }
    };
};

// ============================================================================
// SELLER PLACEMENT REQUEST (SPONSORED / TOP_SELLERS) & ADMIN MASTER CONTROL
// ============================================================================

// Seller: Submit Sponsored or Top Sellers placement request for own active offer
const requestWebsitePlacement = async (sellerId, identifier, { requestType, sellerNote }) => {
    const clean = String(identifier).trim();
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(clean);
    const websiteLookup = isObjectId ? { _id: clean } : { slug: clean.toLowerCase() };

    let targetDoc = await Website.findOne({ ...websiteLookup, sellerId });

    if (!targetDoc) {
        const parentWebsite = await Website.findOne(websiteLookup).select('_id').lean();
        if (parentWebsite) {
            targetDoc = await WebsiteListing.findOne({ websiteId: parentWebsite._id, sellerId });
        } else if (isObjectId) {
            targetDoc = await WebsiteListing.findOne({ _id: clean, sellerId });
        }
    }

    if (!targetDoc) {
        throw ApiError(404, 'Website offer not found');
    }

    if (targetDoc.status !== 'ACTIVE' || !targetDoc.isVerified) {
        throw ApiError(
            400,
            'Only active and verified website listings can request Sponsored or Top Sellers placement.'
        );
    }

    if (targetDoc.placementRequest?.status === 'PENDING') {
        throw ApiError(
            409,
            `You already have a pending ${targetDoc.placementRequest.requestType} placement request for this website.`
        );
    }

    if (requestType === 'SPONSORED' && targetDoc.isSponsored) {
        throw ApiError(400, 'This website listing is already a Sponsored listing.');
    }

    if (
        requestType === 'TOP_SELLERS' &&
        targetDoc.displayOrder !== null &&
        targetDoc.displayOrder !== undefined
    ) {
        throw ApiError(400, 'This website listing is already ranked in Top Sellers.');
    }

    targetDoc.placementRequest = {
        requestType,
        status: 'PENDING',
        requestedAt: new Date(),
        reviewedAt: null,
        sellerNote: sellerNote || null,
        adminNote: null
    };

    await targetDoc.save();

    return {
        offerId: targetDoc._id,
        placementRequest: targetDoc.placementRequest
    };
};

// Admin: List all Seller Placement Requests across Website & WebsiteListing
const getAdminWebsitePlacementRequests = async ({
    page = 1,
    limit = 10,
    status,
    requestType,
    search
}) => {
    const baseFilter = {
        'placementRequest.requestType': { $in: ['SPONSORED', 'TOP_SELLERS'] },
        'placementRequest.status': status || { $in: ['PENDING', 'APPROVED', 'REJECTED'] }
    };

    if (requestType) {
        baseFilter['placementRequest.requestType'] = requestType;
    }

    const [primaryRequests, secondaryRequests] = await Promise.all([
        Website.find(baseFilter)
            .select('_id domain slug price turnaroundDays status isVerified isSponsored sponsoredOrder displayOrder placementRequest sellerId')
            .populate('sellerId', 'name companyName email slug avatar')
            .lean(),
        WebsiteListing.find(baseFilter)
            .select('_id websiteId price turnaroundDays status isVerified isSponsored sponsoredOrder displayOrder placementRequest sellerId')
            .populate('sellerId', 'name companyName email slug avatar')
            .lean()
    ]);

    const parentIds = secondaryRequests.map((item) => item.websiteId).filter(Boolean);
    const parentWebsites =
        parentIds.length > 0
            ? await Website.find({ _id: { $in: parentIds } }).select('_id domain slug').lean()
            : [];

    const parentMap = new Map(parentWebsites.map((w) => [String(w._id), w]));

    let combined = [
        ...primaryRequests.map((doc) => ({
            offerId: doc._id,
            websiteId: doc._id,
            offerSource: 'WEBSITE',
            domain: doc.domain,
            slug: doc.slug,
            price: doc.price,
            turnaroundDays: doc.turnaroundDays,
            offerStatus: doc.status,
            isSponsored: doc.isSponsored ?? false,
            sponsoredOrder: doc.sponsoredOrder ?? null,
            displayOrder: doc.displayOrder ?? null,
            seller: doc.sellerId,
            placementRequest: doc.placementRequest
        })),
        ...secondaryRequests
            .map((doc) => {
                const parent = parentMap.get(String(doc.websiteId));
                if (!parent) return null;
                return {
                    offerId: doc._id,
                    websiteId: parent._id,
                    offerSource: 'LISTING',
                    domain: parent.domain,
                    slug: parent.slug,
                    price: doc.price,
                    turnaroundDays: doc.turnaroundDays,
                    offerStatus: doc.status,
                    isSponsored: doc.isSponsored ?? false,
                    sponsoredOrder: doc.sponsoredOrder ?? null,
                    displayOrder: doc.displayOrder ?? null,
                    seller: doc.sellerId,
                    placementRequest: doc.placementRequest
                };
            })
            .filter(Boolean)
    ];

    if (search) {
        const q = String(search).trim().toLowerCase();
        combined = combined.filter(
            (item) =>
                String(item.domain || '').toLowerCase().includes(q) ||
                String(item.seller?.name || '').toLowerCase().includes(q) ||
                String(item.seller?.email || '').toLowerCase().includes(q)
        );
    }

    combined.sort(
        (a, b) =>
            new Date(b.placementRequest?.requestedAt || 0) -
            new Date(a.placementRequest?.requestedAt || 0)
    );

    const numericPage = Math.max(1, Number(page) || 1);
    const numericLimit = Math.max(1, Number(limit) || 10);
    const total = combined.length;
    const skip = (numericPage - 1) * numericLimit;

    return {
        requests: combined.slice(skip, skip + numericLimit),
        pagination: {
            total,
            page: numericPage,
            limit: numericLimit,
            totalPages: Math.ceil(total / numericLimit)
        }
    };
};

// Admin: Approve or Reject a Seller Placement Request
const reviewWebsitePlacementRequest = async (offerId, { action, slotOrOrder, adminNote }) => {
    let offerSource = 'WEBSITE';
    let targetDoc = await Website.findById(offerId);
    let masterWebsiteId = targetDoc?._id;

    if (!targetDoc) {
        targetDoc = await WebsiteListing.findById(offerId);
        offerSource = 'LISTING';
        masterWebsiteId = targetDoc?.websiteId;
    }

    if (!targetDoc) {
        throw ApiError(404, 'Website offer not found');
    }

    const reqType = targetDoc.placementRequest?.requestType;
    if (!reqType || reqType === 'NONE' || targetDoc.placementRequest?.status !== 'PENDING') {
        throw ApiError(400, 'No pending placement request found for this offer');
    }

    if (action === 'REJECT') {
        targetDoc.placementRequest.status = 'REJECTED';
        targetDoc.placementRequest.reviewedAt = new Date();
        targetDoc.placementRequest.adminNote = adminNote || null;
        await targetDoc.save();

        return {
            offerId: targetDoc._id,
            offerSource,
            placementRequest: targetDoc.placementRequest
        };
    }

    // action === 'APPROVE'
    if (targetDoc.status !== 'ACTIVE' || !targetDoc.isVerified) {
        throw ApiError(400, 'Cannot approve placement request because this offer is not active.');
    }

    if (reqType === 'SPONSORED') {
        const [primarySponsors, secondarySponsors] = await Promise.all([
            Website.countDocuments({ _id: masterWebsiteId, isSponsored: true }),
            WebsiteListing.countDocuments({ websiteId: masterWebsiteId, isSponsored: true })
        ]);

        const totalSponsors = primarySponsors + secondarySponsors;
        if (!targetDoc.isSponsored && totalSponsors >= 3) {
            throw ApiError(
                400,
                'Maximum 3 Sponsored sellers are already active for this website. Remove an existing sponsor first.'
            );
        }

        const targetSlot = slotOrOrder ? Math.min(3, Math.max(1, Number(slotOrOrder))) : totalSponsors + 1;

        const [masterDoc, listingDocs] = await Promise.all([
            Website.findById(masterWebsiteId),
            WebsiteListing.find({ websiteId: masterWebsiteId })
        ]);

        for (const d of [masterDoc, ...listingDocs]) {
            if (d && String(d._id) !== String(targetDoc._id) && d.isSponsored && d.sponsoredOrder >= targetSlot) {
                d.sponsoredOrder = Math.min(3, d.sponsoredOrder + 1);
                await d.save();
            }
        }

        targetDoc.isSponsored = true;
        targetDoc.sponsoredOrder = targetSlot;
        targetDoc.isOfferVisible = true;
    } else if (reqType === 'TOP_SELLERS') {
        const targetOrder = slotOrOrder ? Math.max(1, Number(slotOrOrder)) : 1;

        const [masterDoc, listingDocs] = await Promise.all([
            Website.findById(masterWebsiteId),
            WebsiteListing.find({ websiteId: masterWebsiteId })
        ]);

        for (const d of [masterDoc, ...listingDocs]) {
            if (
                d &&
                String(d._id) !== String(targetDoc._id) &&
                d.displayOrder !== null &&
                d.displayOrder !== undefined &&
                d.displayOrder >= targetOrder
            ) {
                d.displayOrder = d.displayOrder + 1;
                await d.save();
            }
        }

        targetDoc.displayOrder = targetOrder;
        targetDoc.isOfferVisible = true;
    }

    targetDoc.placementRequest.status = 'APPROVED';
    targetDoc.placementRequest.reviewedAt = new Date();
    targetDoc.placementRequest.adminNote = adminNote || null;

    await targetDoc.save();
    await normalizeDomainOfferOrders(masterWebsiteId);

    return {
        offerId: targetDoc._id,
        offerSource,
        isSponsored: targetDoc.isSponsored,
        sponsoredOrder: targetDoc.sponsoredOrder,
        displayOrder: targetDoc.displayOrder,
        placementRequest: targetDoc.placementRequest
    };
};

// Admin Master Control View: Get Full Website Details + All Sellers & Placement States
const getAdminWebsiteManageDetails = async (identifier) => {
    const website = await Website.findOne(buildWebsiteIdentifierQuery(identifier))
        .populate('sellerId', 'name companyName email slug avatar status isDeleted createdAt')
        .lean();

    if (!website) {
        throw ApiError(404, 'Website not found');
    }

    const competingListings = await WebsiteListing.find({ websiteId: website._id })
        .populate('sellerId', 'name companyName email slug avatar status isDeleted createdAt')
        .lean();

    const allSellers = [
        {
            offerId: website._id,
            websiteId: website._id,
            listingId: null,
            offerSource: 'WEBSITE',
            seller: website.sellerId,
            price: website.price,
            contentWritingPrice: website.contentWritingPrice ?? 0,
            linkInsertionPrice: website.linkInsertionPrice ?? null,
            turnaroundDays: website.turnaroundDays,
            maxLinksAllowed: website.maxLinksAllowed ?? 2,
            linkType: website.linkType ?? 'DoFollow',
            samplePostUrl: website.samplePostUrl ?? null,
            description: website.description ?? null,
            allowAdult: website.allowAdult ?? false,
            allowGambling: website.allowGambling ?? false,
            allowCasinoBetting: website.allowCasinoBetting ?? false,
            status: website.status,
            isVerified: website.isVerified,
            isOfferVisible: website.isOfferVisible ?? true,
            isSponsored: website.isSponsored ?? false,
            sponsoredOrder: website.sponsoredOrder ?? null,
            displayOrder: website.displayOrder ?? null,
            placementRequest: website.placementRequest || { requestType: 'NONE', status: 'NONE' },
            adminReviewNotes: website.adminReviewNotes ?? null,
            createdAt: website.createdAt
        },
        ...competingListings.map((item) => ({
            offerId: item._id,
            websiteId: website._id,
            listingId: item._id,
            offerSource: 'LISTING',
            seller: item.sellerId,
            price: item.price,
            contentWritingPrice: item.contentWritingPrice ?? 0,
            linkInsertionPrice: item.linkInsertionPrice ?? null,
            turnaroundDays: item.turnaroundDays,
            maxLinksAllowed: item.maxLinksAllowed ?? 2,
            linkType: item.linkType ?? 'DoFollow',
            samplePostUrl: item.samplePostUrl ?? null,
            description: item.description ?? null,
            allowAdult: item.allowAdult ?? false,
            allowGambling: item.allowGambling ?? false,
            allowCasinoBetting: item.allowCasinoBetting ?? false,
            status: item.status,
            isVerified: item.isVerified,
            isOfferVisible: item.isOfferVisible ?? true,
            isSponsored: item.isSponsored ?? false,
            sponsoredOrder: item.sponsoredOrder ?? null,
            displayOrder: item.displayOrder ?? null,
            placementRequest: item.placementRequest || { requestType: 'NONE', status: 'NONE' },
            adminReviewNotes: item.adminReviewNotes ?? null,
            createdAt: item.createdAt
        }))
    ].sort(compareUnifiedOffers);

    const summary = {
        totalSellers: allSellers.length,
        activeSellersCount: allSellers.filter((s) => s.status === 'ACTIVE' && s.isVerified).length,
        pendingSellersCount: allSellers.filter((s) => s.status === 'PENDING_VERIFICATION').length,
        sponsoredCount: allSellers.filter((s) => s.isSponsored).length,
        topSellersCount: allSellers.filter((s) => s.displayOrder !== null && s.displayOrder !== undefined).length
    };

    return {
        domainInfo: {
            _id: website._id,
            domain: website.domain,
            slug: website.slug,
            categories: website.categories,
            country: website.country,
            otherCountries: website.otherCountries,
            otherCountriesCount: website.otherCountriesCount,
            languages: website.languages,
            mozDA: website.mozDA,
            ahrefsDR: website.ahrefsDR,
            semrushAS: website.semrushAS,
            monthlyTraffic: website.monthlyTraffic,
            semrushTraffic: website.semrushTraffic,
            ahrefsTraffic: website.ahrefsTraffic,
            followedBacklinks: website.followedBacklinks,
            noFollowedBacklinks: website.noFollowedBacklinks,
            domainAge: website.domainAge,
            totalDeals: website.totalDeals,
            status: website.status,
            isVerified: website.isVerified,
            isInhouse: website.isInhouse,
            showOnLandingPage: website.showOnLandingPage,
            createdAt: website.createdAt
        },
        summary,
        sellers: allSellers
    };
};

// Admin Master Control Update: Assign/Remove Sponsored (Max 3), Display Order, Visibility, Status & Pricing
const updateAdminWebsiteOffersRanking = async (identifier, { offers = [] }) => {
    const masterWebsite = await Website.findOne(buildWebsiteIdentifierQuery(identifier));
    if (!masterWebsite) {
        throw ApiError(404, 'Website not found');
    }

    const competingListings = await WebsiteListing.find({ websiteId: masterWebsite._id });

    const docMap = new Map();
    docMap.set(String(masterWebsite._id), { type: 'WEBSITE', doc: masterWebsite });
    for (const listing of competingListings) {
        docMap.set(String(listing._id), { type: 'LISTING', doc: listing });
    }

    for (const updateItem of offers) {
        const entry = docMap.get(String(updateItem.offerId));
        if (!entry) {
            throw ApiError(404, `Offer '${updateItem.offerId}' does not belong to this website`);
        }

        const { doc } = entry;

        if (updateItem.status !== undefined) {
            if (updateItem.status === 'ACTIVE') {
                if (entry.type === 'WEBSITE') {
                    try {
                        doc.categories = await validateAndNormalizeCategoryGroups(doc.categories);
                    } catch (err) {
                        throw ApiError(
                            400,
                            'Cannot activate website until all its categories and subcategories are approved first.'
                        );
                    }
                } else if (masterWebsite.status !== 'ACTIVE' || !masterWebsite.isVerified) {
                    throw ApiError(
                        400,
                        'Cannot activate competing listing until the master website is active first.'
                    );
                }
                doc.isVerified = true;
                doc.verifiedAt = new Date();
            } else {
                doc.isVerified = false;
                doc.isSponsored = false;
                doc.sponsoredOrder = null;
            }
            doc.status = updateItem.status;
        }

        if (updateItem.isOfferVisible !== undefined) {
            doc.isOfferVisible = updateItem.isOfferVisible;
            if (!updateItem.isOfferVisible) {
                doc.isSponsored = false;
                doc.sponsoredOrder = null;
            }
        }

        if (updateItem.isSponsored !== undefined) {
            if (updateItem.isSponsored) {
                if (doc.status !== 'ACTIVE' || !doc.isVerified || doc.isOfferVisible === false) {
                    throw ApiError(400, 'Only active and visible offers can be marked as Sponsored.');
                }
                doc.isSponsored = true;
                doc.sponsoredOrder = updateItem.sponsoredOrder ?? doc.sponsoredOrder ?? 3;
            } else {
                doc.isSponsored = false;
                doc.sponsoredOrder = null;
            }
        } else if (updateItem.sponsoredOrder !== undefined) {
            if (updateItem.sponsoredOrder === null) {
                doc.isSponsored = false;
                doc.sponsoredOrder = null;
            } else {
                if (doc.status !== 'ACTIVE' || !doc.isVerified || doc.isOfferVisible === false) {
                    throw ApiError(400, 'Only active and visible offers can be assigned a Sponsored slot.');
                }
                doc.isSponsored = true;
                doc.sponsoredOrder = updateItem.sponsoredOrder;
            }
        }

        if (updateItem.displayOrder !== undefined) {
            doc.displayOrder = updateItem.displayOrder;
        }

        if (updateItem.price !== undefined) doc.price = updateItem.price;
        if (updateItem.contentWritingPrice !== undefined) {
            doc.contentWritingPrice = updateItem.contentWritingPrice;
        }
        if (updateItem.linkInsertionPrice !== undefined) {
            doc.linkInsertionPrice = updateItem.linkInsertionPrice;
        }
        if (updateItem.turnaroundDays !== undefined) {
            doc.turnaroundDays = updateItem.turnaroundDays;
        }
        if (updateItem.adminReviewNotes !== undefined) {
            doc.adminReviewNotes = updateItem.adminReviewNotes;
        }
    }

    const allCurrentDocs = [masterWebsite, ...competingListings];
    const sponsoredDocs = allCurrentDocs.filter((d) => d.isSponsored);

    if (sponsoredDocs.length > 3) {
        throw ApiError(
            400,
            'Maximum 3 Sponsored sellers are allowed per website. Please un-sponsor an existing slot first.'
        );
    }

    await Promise.all([
        masterWebsite.save(),
        ...competingListings.map((doc) => doc.save())
    ]);

    await normalizeDomainOfferOrders(masterWebsite._id);

    return getAdminWebsiteManageDetails(masterWebsite._id);
};

const updateSellerWebsiteById = async (sellerId, identifier, updateData) => {
    const cleanIdentifier = String(identifier).trim();
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(cleanIdentifier);
    const websiteLookup = isObjectId
        ? { _id: cleanIdentifier }
        : { slug: cleanIdentifier.toLowerCase() };

    // 1. Primary Website Offer owned by this Seller
    const website = await Website.findOne({
        ...websiteLookup,
        sellerId
    });

    if (website) {
        if (website.status === 'SUSPENDED') {
            throw ApiError(403, 'Suspended website listings cannot be edited. Please contact support.');
        }

        let hasPendingCategory = false;
        const { isCustomCategory, countries, languages, categories, ...rawRest } = updateData;
        const cleanUpdateData = stripUndefinedFields(rawRest);

        if (categories !== undefined) {
            const resolvedCategoryGroups = await resolveOrRequestCategoryGroupsForWebsite(
                sellerId,
                categories
            );
            cleanUpdateData.categories = resolvedCategoryGroups.categories;
            hasPendingCategory =
                resolvedCategoryGroups.categoryApproval.isNewCategoryRequested ||
                resolvedCategoryGroups.categoryApproval.hasPendingSubCategories;
        }

        if (countries !== undefined) {
            const resolvedCountries = await validateAndNormalizeCountries(countries);
            cleanUpdateData.country = resolvedCountries.country;
            cleanUpdateData.otherCountries = resolvedCountries.otherCountries;
            cleanUpdateData.otherCountriesCount = resolvedCountries.otherCountriesCount;
        }

        if (languages !== undefined) {
            cleanUpdateData.languages = await validateAndNormalizeLanguages(languages);
        }

        Object.assign(website, cleanUpdateData);

        const wasSponsored = Boolean(website.isSponsored);
        if (website.status === 'REJECTED' || hasPendingCategory) {
            website.status = 'PENDING_VERIFICATION';
            website.isVerified = false;
            website.verifiedAt = null;
            website.adminReviewNotes = null;
            website.isSponsored = false;
            website.sponsoredOrder = null;
        }

        await website.save();

        if (wasSponsored && website.status !== 'ACTIVE') {
            await normalizeDomainOfferOrders(website._id);
        }

        return {
            ...formatSellerUnifiedWebsite(website.toObject()),
            listingId: null,
            offerSource: 'WEBSITE',
            canEditDomainDetails: true
        };
    }

    // 2. Competing WebsiteListing Offer owned by this Seller (by website slug, website _id, or listing _id)
    let parentWebsite = await Website.findOne(websiteLookup)
        .select(`_id ${PARENT_WEBSITE_INHERIT_FIELDS}`)
        .lean();

    let secondaryListing = null;

    if (parentWebsite) {
        secondaryListing = await WebsiteListing.findOne({
            websiteId: parentWebsite._id,
            sellerId
        });
    } else if (isObjectId) {
        secondaryListing = await WebsiteListing.findOne({
            _id: cleanIdentifier,
            sellerId
        });
        if (secondaryListing) {
            parentWebsite = await Website.findById(secondaryListing.websiteId)
                .select(`_id ${PARENT_WEBSITE_INHERIT_FIELDS}`)
                .lean();
        }
    }

    if (secondaryListing) {
        if (!parentWebsite) {
            throw ApiError(404, 'Parent website for this listing is no longer available');
        }

        if (secondaryListing.status === 'SUSPENDED') {
            throw ApiError(403, 'Suspended website listings cannot be edited. Please contact support.');
        }

        const allowedOfferFields = [
            'price',
            'contentWritingPrice',
            'linkInsertionPrice',
            'turnaroundDays',
            'maxLinksAllowed',
            'linkType',
            'samplePostUrl',
            'description',
            'allowAdult',
            'allowGambling',
            'allowCasinoBetting'
        ];

        let hasAnyOfferChange = false;
        for (const field of allowedOfferFields) {
            if (updateData[field] !== undefined) {
                secondaryListing[field] = updateData[field];
                hasAnyOfferChange = true;
            }
        }

        if (!hasAnyOfferChange) {
            throw ApiError(
                400,
                'Domain-level attributes (categories, countries, languages, SEO metrics) cannot be edited on a competing listing. You can only update your commercial offer fields.'
            );
        }

        const wasSponsored = Boolean(secondaryListing.isSponsored);
        if (secondaryListing.status === 'REJECTED') {
            secondaryListing.status = 'PENDING_VERIFICATION';
            secondaryListing.isVerified = false;
            secondaryListing.verifiedAt = null;
            secondaryListing.adminReviewNotes = null;
            secondaryListing.isSponsored = false;
            secondaryListing.sponsoredOrder = null;
        }

        await secondaryListing.save();

        if (wasSponsored && secondaryListing.status !== 'ACTIVE') {
            await normalizeDomainOfferOrders(parentWebsite._id);
        }

        return {
            ...formatSellerUnifiedWebsite(secondaryListing.toObject(), parentWebsite),
            listingId: secondaryListing._id,
            offerSource: 'LISTING',
            canEditDomainDetails: false
        };
    }

    throw ApiError(404, 'Website listing not found');
};

const getSellerWebsiteDetailsById = async (sellerId, identifier) => {
    const cleanIdentifier = String(identifier).trim();
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(cleanIdentifier);
    const websiteLookup = isObjectId
        ? { _id: cleanIdentifier }
        : { slug: cleanIdentifier.toLowerCase() };

    const website = await Website.findOne({
        ...websiteLookup,
        sellerId
    })
        .select('-isInhouse -showOnLandingPage -thumbnail -__v')
        .lean();

    if (website) {
        return {
            ...formatSellerUnifiedWebsite(website),
            listingId: null,
            offerSource: 'WEBSITE',
            canEditDomainDetails: true
        };
    }

    let parentWebsite = await Website.findOne(websiteLookup)
        .select(`_id ${PARENT_WEBSITE_INHERIT_FIELDS}`)
        .lean();

    let secondaryListing = null;

    if (parentWebsite) {
        secondaryListing = await WebsiteListing.findOne({
            websiteId: parentWebsite._id,
            sellerId
        })
            .select('-__v')
            .lean();
    } else if (isObjectId) {
        secondaryListing = await WebsiteListing.findOne({
            _id: cleanIdentifier,
            sellerId
        })
            .select('-__v')
            .lean();

        if (secondaryListing) {
            parentWebsite = await Website.findById(secondaryListing.websiteId)
                .select(`_id ${PARENT_WEBSITE_INHERIT_FIELDS}`)
                .lean();
        }
    }

    if (secondaryListing) {
        if (!parentWebsite) {
            throw ApiError(404, 'Parent website for this listing is no longer available');
        }

        return {
            ...formatSellerUnifiedWebsite(secondaryListing, parentWebsite),
            listingId: secondaryListing._id,
            offerSource: 'LISTING',
            canEditDomainDetails: false
        };
    }

    throw ApiError(404, 'Website listing not found');
};

// ============================================================================
// ADMIN DEDICATED IN-HOUSE WEBSITES SERVICE FUNCTIONS (Cloudinary Image Lifecycle)
// ============================================================================

const createInhouseWebsiteByAdmin = async (adminId, validatedData, localFilePath) => {
    const { domain } = validatedData;
    const imageSource = localFilePath || validatedData.thumbnail;

    const existingMasterWebsite = await Website.findOne({ domain }).select('_id domain').lean();
    if (existingMasterWebsite) {
        removeLocalFile(localFilePath);
        throw ApiError(409, `Domain '${domain}' is already registered on the marketplace.`, [
            { field: 'domain', message: `Domain '${domain}' already exists.` }
        ]);
    }

    let resolvedCountries;
    let normalizedLanguages;
    let resolvedCategoryGroups;

    try {
        [resolvedCountries, normalizedLanguages, resolvedCategoryGroups] = await Promise.all([
            validateAndNormalizeCountries(validatedData.countries),
            validateAndNormalizeLanguages(validatedData.languages),
            validateAndNormalizeCategoryGroups(validatedData.categories)
        ]);
    } catch (err) {
        removeLocalFile(localFilePath);
        throw err;
    }

    let thumbnailUrl = null;
    if (imageSource) {
        thumbnailUrl = await uploadOnCloudinary(imageSource, INHOUSE_CLOUDINARY_FOLDER);
        if (!thumbnailUrl) {
            throw ApiError(400, 'Failed to process or upload thumbnail image to Cloudinary');
        }
    }

    const slug = await generateDomainSlug(Website, domain);

    try {
        const inhouseWebsite = await Website.create({
            sellerId: adminId,
            domain,
            slug,
            country: resolvedCountries.country,
            otherCountries: resolvedCountries.otherCountries,
            otherCountriesCount: resolvedCountries.otherCountriesCount,
            categories: resolvedCategoryGroups,
            languages: normalizedLanguages,

            price: validatedData.price,
            contentWritingPrice: validatedData.contentWritingPrice ?? 0,
            linkInsertionPrice: validatedData.linkInsertionPrice ?? null,
            turnaroundDays: validatedData.turnaroundDays ?? 3,
            maxLinksAllowed: validatedData.maxLinksAllowed ?? 2,
            linkType: validatedData.linkType ?? 'DoFollow',
            samplePostUrl: validatedData.samplePostUrl ?? null,
            description: validatedData.description ?? null,

            thumbnail: thumbnailUrl,
            isInhouse: true,
            showOnLandingPage: validatedData.showOnLandingPage ?? false,

            allowAdult: validatedData.allowAdult ?? false,
            allowGambling: validatedData.allowGambling ?? false,
            allowCasinoBetting: validatedData.allowCasinoBetting ?? false,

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

            isVerified: true,
            verifiedAt: new Date(),
            status: 'ACTIVE'
        });

        return inhouseWebsite;
    } catch (error) {
        if (thumbnailUrl) {
            await deleteFromCloudinary(thumbnailUrl);
        }
        throw error;
    }
};

const getAdminInhouseWebsitesList = async ({
    page = 1,
    limit = 10,
    status,
    category,
    subCategory,
    country,
    language,
    showOnLandingPage,
    allowAdult,
    allowGambling,
    allowCasinoBetting,
    search
}) => {
    const filter = { isInhouse: true };

    if (status) filter.status = status;
    applyCategoryAndSubCategoryFilter(filter, category, subCategory);
    if (country) {
        const countryRegex = { $regex: new RegExp(`^${escapeRegex(country)}$`, 'i') };
        filter.$or = [{ country: countryRegex }, { otherCountries: countryRegex }];
    }
    if (language) {
        filter.languages = { $regex: new RegExp(`^${escapeRegex(language)}$`, 'i') };
    }
    if (typeof showOnLandingPage === 'boolean') {
        filter.showOnLandingPage = showOnLandingPage;
    }
    if (typeof allowAdult === 'boolean') {
        filter.allowAdult = allowAdult;
    }
    if (typeof allowGambling === 'boolean') {
        filter.allowGambling = allowGambling;
    }
    if (typeof allowCasinoBetting === 'boolean') {
        filter.allowCasinoBetting = allowCasinoBetting;
    }
    if (search) {
        filter.domain = { $regex: escapeRegex(search), $options: 'i' };
    }

    const skip = (page - 1) * limit;

    const [websites, total] = await Promise.all([
        Website.find(filter)
            .populate('sellerId', 'name email role')
            .sort({ createdAt: -1 })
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

const updateInhouseWebsiteByAdmin = async (identifier, updateData, localFilePath) => {
    const existingWebsite = await Website.findOne({
        ...buildWebsiteIdentifierQuery(identifier),
        isInhouse: true
    });

    if (!existingWebsite) {
        removeLocalFile(localFilePath);
        throw ApiError(404, 'In-house website not found');
    }

    const { countries, languages, categories, ...rawRest } = updateData;
    const cleanUpdateData = stripUndefinedFields(rawRest);

    if (!localFilePath && Object.keys(cleanUpdateData).length === 0) {
        throw ApiError(400, 'At least one field or thumbnail image is required to update');
    }

    try {
        if (categories !== undefined) {
            cleanUpdateData.categories = await validateAndNormalizeCategoryGroups(categories);
        }

        if (countries !== undefined) {
            const resolvedCountries = await validateAndNormalizeCountries(countries);
            cleanUpdateData.country = resolvedCountries.country;
            cleanUpdateData.otherCountries = resolvedCountries.otherCountries;
            cleanUpdateData.otherCountriesCount = resolvedCountries.otherCountriesCount;
        }

        if (languages !== undefined) {
            cleanUpdateData.languages = await validateAndNormalizeLanguages(languages);
        }
    } catch (err) {
        removeLocalFile(localFilePath);
        throw err;
    }

    let newThumbnailUrl = null;
    const newImageSource = localFilePath || cleanUpdateData.thumbnail;

    if (newImageSource) {
        newThumbnailUrl = await uploadOnCloudinary(newImageSource, INHOUSE_CLOUDINARY_FOLDER);
        if (!newThumbnailUrl) {
            throw ApiError(400, 'Failed to process or upload new thumbnail image to Cloudinary');
        }
        cleanUpdateData.thumbnail = newThumbnailUrl;
    }

    const oldThumbnailUrl = existingWebsite.thumbnail;
    const wasSponsored = Boolean(existingWebsite.isSponsored);

    if (cleanUpdateData.status === 'ACTIVE') {
        cleanUpdateData.isVerified = true;
        if (!existingWebsite.verifiedAt) {
            cleanUpdateData.verifiedAt = new Date();
        }
    } else if (cleanUpdateData.status === 'SUSPENDED') {
        cleanUpdateData.isVerified = false;
        cleanUpdateData.isSponsored = false;
        cleanUpdateData.sponsoredOrder = null;
    }

    try {
        Object.assign(existingWebsite, cleanUpdateData);
        await existingWebsite.save();

        if (wasSponsored && cleanUpdateData.status === 'SUSPENDED') {
            await normalizeDomainOfferOrders(existingWebsite._id);
        }

        if (newThumbnailUrl && oldThumbnailUrl && newThumbnailUrl !== oldThumbnailUrl) {
            await deleteFromCloudinary(oldThumbnailUrl);
        }

        return existingWebsite;
    } catch (error) {
        if (newThumbnailUrl) {
            await deleteFromCloudinary(newThumbnailUrl);
        }
        throw error;
    }
};

const deleteInhouseWebsiteByAdmin = async (identifier) => {
    const existingWebsite = await Website.findOne({
        ...buildWebsiteIdentifierQuery(identifier),
        isInhouse: true
    });

    if (!existingWebsite) {
        throw ApiError(404, 'In-house website not found');
    }

    if (existingWebsite.thumbnail) {
        await deleteFromCloudinary(existingWebsite.thumbnail);
    }

    await Website.findByIdAndDelete(existingWebsite._id);
    return existingWebsite;
};

// Public Seller Portfolio / Storefront (GET /api/v1/public/sellers/:slug)
const getPublicSellerProfileBySlug = async (
    slug,
    { page = 1, limit = 10, category, subCategory, country, language, search } = {}
) => {
    const cleanSlug = String(slug || '').trim().toLowerCase();
    if (!cleanSlug) {
        throw ApiError(400, 'Seller slug is required');
    }

    const seller = await User.findOne({
        slug: cleanSlug,
        role: 'SELLER',
        status: 'ACTIVE',
        isDeleted: { $ne: true }
    })
        .select(
            'name companyName slug avatar tagline bio country city specializations experienceYears responseTime websiteUrl email socialProfiles showEmailPublicly showSocialLinksPublicly createdAt'
        )
        .lean();

    if (!seller) {
        throw ApiError(404, 'Seller profile not found or currently unavailable');
    }

    const activeFilter = {
        sellerId: seller._id,
        status: 'ACTIVE',
        isVerified: true
    };

    const [primaryDocs, secondaryDocs] = await Promise.all([
        Website.find(activeFilter)
            .select('-isInhouse -showOnLandingPage -thumbnail -adminReviewNotes -__v')
            .lean(),
        WebsiteListing.find(activeFilter)
            .select('-adminReviewNotes -__v')
            .lean()
    ]);

    const parentIds = secondaryDocs.map((doc) => doc.websiteId).filter(Boolean);
    const parentWebsites =
        parentIds.length > 0
            ? await Website.find({
                  _id: { $in: parentIds },
                  status: 'ACTIVE',
                  isVerified: true
              })
                  .select(PARENT_WEBSITE_INHERIT_FIELDS)
                  .lean()
            : [];

    const parentWebsiteMap = new Map(
        parentWebsites.map((site) => [String(site._id), site])
    );

    const allUnifiedWebsites = [
        ...primaryDocs.map((doc) => formatSellerUnifiedWebsite(doc)),
        ...secondaryDocs.map((doc) =>
            formatSellerUnifiedWebsite(doc, parentWebsiteMap.get(String(doc.websiteId)) || null)
        )
    ]
        .filter(Boolean)
        .map(({ isVerified, status, verifiedAt, adminReviewNotes, ...publicWebsite }) => publicWebsite);

    const totalDeals = allUnifiedWebsites.reduce(
        (sum, site) => sum + (Number(site.totalDeals) || 0),
        0
    );

    let filteredWebsites = [...allUnifiedWebsites];

    const hasCategory = category && category !== 'All';
    const hasSubCategory = subCategory && subCategory !== 'All';
    if (hasCategory || hasSubCategory) {
        const catLower = hasCategory ? String(category).trim().toLowerCase() : null;
        const subLower = hasSubCategory ? String(subCategory).trim().toLowerCase() : null;

        filteredWebsites = filteredWebsites.filter((item) =>
            (item.categories || []).some((group) => {
                const catMatch = !catLower || String(group.category).trim().toLowerCase() === catLower;
                const subMatch =
                    !subLower ||
                    (group.subCategories || []).some(
                        (s) => String(s).trim().toLowerCase() === subLower
                    );
                return catMatch && subMatch;
            })
        );
    }

    if (country) {
        const countryLower = String(country).trim().toLowerCase();
        filteredWebsites = filteredWebsites.filter((item) => {
            const primaryMatch = String(item.country || '').trim().toLowerCase() === countryLower;
            const otherMatch = (item.otherCountries || []).some(
                (c) => String(c).trim().toLowerCase() === countryLower
            );
            return primaryMatch || otherMatch;
        });
    }

    if (language) {
        const langLower = String(language).trim().toLowerCase();
        filteredWebsites = filteredWebsites.filter((item) =>
            (item.languages || []).some((l) => String(l).trim().toLowerCase() === langLower)
        );
    }

    if (search) {
        const searchLower = String(search).trim().toLowerCase();
        filteredWebsites = filteredWebsites.filter((item) =>
            String(item.domain || '').toLowerCase().includes(searchLower)
        );
    }

    filteredWebsites.sort(
        (a, b) =>
            (Number(b.totalDeals) || 0) - (Number(a.totalDeals) || 0) ||
            (Number(b.ahrefsDR) || 0) - (Number(a.ahrefsDR) || 0)
    );

    const numericPage = Math.max(1, Number(page) || 1);
    const numericLimit = Math.max(1, Number(limit) || 10);
    const total = filteredWebsites.length;
    const skip = (numericPage - 1) * numericLimit;
    const paginatedWebsites = filteredWebsites.slice(skip, skip + numericLimit);

    const showEmail = seller.showEmailPublicly ?? true;
    const showSocials = seller.showSocialLinksPublicly ?? true;

    return {
        seller: {
            _id: seller._id,
            name: seller.name,
            companyName: seller.companyName || null,
            slug: seller.slug,
            avatar: seller.avatar || null,
            tagline: seller.tagline || null,
            bio: seller.bio || null,
            country: seller.country || null,
            city: seller.city || null,
            specializations: Array.isArray(seller.specializations) ? seller.specializations : [],
            experienceYears: seller.experienceYears ?? 0,
            responseTime: seller.responseTime || 'Within 24 hours',
            websiteUrl: seller.websiteUrl || null,
            email: showEmail ? seller.email || null : null,
            socialProfiles: showSocials
                ? {
                      linkedin: seller.socialProfiles?.linkedin || null,
                      facebook: seller.socialProfiles?.facebook || null,
                      instagram: seller.socialProfiles?.instagram || null,
                      twitter: seller.socialProfiles?.twitter || null,
                      youtube: seller.socialProfiles?.youtube || null
                  }
                : null,
            memberSince: seller.createdAt
        },
        stats: {
            totalWebsites: allUnifiedWebsites.length,
            totalDeals
        },
        websites: paginatedWebsites,
        pagination: {
            total,
            page: numericPage,
            limit: numericLimit,
            totalPages: Math.ceil(total / numericLimit)
        }
    };
};

module.exports = {
    getDomainRegistrationHistory,
    addSingleWebsite,
    processBulkCsvUpload,
    getSellerWebsitesList,
    getPublicMarketplaceList,
    getPublicInhouseWebsitesList,
    getAdminWebsitesList,
    getAdminWebsiteById,
    reviewAndVerifyWebsite,
    getPublicWebsiteDetailsById,
    requestWebsitePlacement,
    getAdminWebsitePlacementRequests,
    reviewWebsitePlacementRequest,
    getAdminWebsiteManageDetails,
    updateAdminWebsiteOffersRanking,
    updateSellerWebsiteById,
    getSellerWebsiteDetailsById,
    createInhouseWebsiteByAdmin,
    getAdminInhouseWebsitesList,
    updateInhouseWebsiteByAdmin,
    deleteInhouseWebsiteByAdmin,
    getPublicSellerProfileBySlug
};