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

    // CASE 1: Category already exists in DB (APPROVED / PENDING / REJECTED)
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

    // CASE 2: Brand New Custom Category + Optional SubCategories -> Create PENDING Category for Admin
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

    // Validate Countries (First = Primary, Rest = otherCountries), Languages & Multiple Category Groups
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

        // Commercial Details & Pitch
        price: validatedData.price,
        contentWritingPrice: validatedData.contentWritingPrice ?? 0,
        linkInsertionPrice: validatedData.linkInsertionPrice ?? null,
        turnaroundDays: validatedData.turnaroundDays,
        maxLinksAllowed: validatedData.maxLinksAllowed ?? 2,
        linkType: validatedData.linkType ?? 'DoFollow',
        samplePostUrl: validatedData.samplePostUrl ?? null,
        description: validatedData.description ?? null,

        // Restricted Niche Acceptance Flags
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

                // Support both new "categories" column ("Tech:SaaS,AI|Marketing:SEO") and legacy "category" + optional "subCategories" columns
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

                    // Build fast O(1) lookup maps for categories, countries, and languages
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

                        // CASE 2 & CASE 3: Domain already exists on the platform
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

                        // CASE 1: Brand new domain -> Validate countries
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

                        // Validate languages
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

                        // Validate multiple categories + optional subCategories per category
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

    // Category & SubCategory filter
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

    // Country filter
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

    // Language filter
    if (language) {
        const langLower = String(language).trim().toLowerCase();
        unifiedList = unifiedList.filter((item) =>
            (item.languages || []).some((l) => String(l).trim().toLowerCase() === langLower)
        );
    }

    // Domain Search filter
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

    // Attach active competing listing counts & lowest starting price per website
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

    if (categories) {
        website.categories = await validateAndNormalizeCategoryGroups(categories);
    }

    // GUARDRAIL: Ensure all Categories & SubCategories are APPROVED before activating the website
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
        .select(
            '-thumbnail -showOnLandingPage -adminReviewNotes -__v -isVerified -status -verifiedAt -createdAt -updatedAt'
        )
        .populate('sellerId', PUBLIC_SELLER_POPULATE_FIELDS)
        .lean();

    if (
        !website ||
        !website.sellerId ||
        website.sellerId.isDeleted ||
        website.sellerId.status !== 'ACTIVE'
    ) {
        throw ApiError(404, 'Website not found or currently unavailable');
    }

    const rawCompetingListings = await WebsiteListing.find({
        websiteId: website._id,
        status: 'ACTIVE',
        isVerified: true
    })
        .select('-adminReviewNotes -__v -isVerified -status -verifiedAt -updatedAt')
        .populate('sellerId', PUBLIC_SELLER_POPULATE_FIELDS)
        .sort({ price: 1, createdAt: 1 })
        .lean();

    const competingListings = rawCompetingListings
        .filter(
            (item) =>
                item.sellerId &&
                !item.sellerId.isDeleted &&
                item.sellerId.status === 'ACTIVE'
        )
        .map((item) => {
            const { sellerId: competingSeller, ...offerDetails } = item;
            return {
                ...offerDetails,
                seller: formatPublicSellerCard(competingSeller)
            };
        });

    const allPrices = [website.price, ...competingListings.map((l) => l.price)];
    const startingPrice = Math.min(...allPrices);

    const { sellerId, ...websiteDetails } = website;

    return {
        ...websiteDetails,
        seller: formatPublicSellerCard(sellerId),
        competingListingsCount: competingListings.length,
        totalSellersCount: 1 + competingListings.length,
        startingPrice,
        listings: competingListings
    };
};

const updateSellerWebsiteById = async (sellerId, identifier, updateData) => {
    const cleanIdentifier = String(identifier).trim();
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(cleanIdentifier);
    const websiteLookup = isObjectId
        ? { _id: cleanIdentifier }
        : { slug: cleanIdentifier.toLowerCase() };

    // 1. Pehle sellerId + (slug ya websiteId) se Primary Website check karein
    const website = await Website.findOne({
        ...websiteLookup,
        sellerId
    });

    if (website) {
        if (website.status === 'SUSPENDED') {
            throw ApiError(403, 'Suspended website listings cannot be edited. Please contact support.');
        }

        let hasPendingCategory = false;

        if (updateData.categories) {
            const resolvedCategoryGroups = await resolveOrRequestCategoryGroupsForWebsite(
                sellerId,
                updateData.categories
            );
            updateData.categories = resolvedCategoryGroups.categories;
            hasPendingCategory =
                resolvedCategoryGroups.categoryApproval.isNewCategoryRequested ||
                resolvedCategoryGroups.categoryApproval.hasPendingSubCategories;
        }

        const { isCustomCategory, countries, languages, ...cleanUpdateData } = updateData;

        if (countries) {
            const resolvedCountries = await validateAndNormalizeCountries(countries);
            cleanUpdateData.country = resolvedCountries.country;
            cleanUpdateData.otherCountries = resolvedCountries.otherCountries;
            cleanUpdateData.otherCountriesCount = resolvedCountries.otherCountriesCount;
        }

        if (languages) {
            cleanUpdateData.languages = await validateAndNormalizeLanguages(languages);
        }

        Object.assign(website, cleanUpdateData);

        // Re-submit for verification if a REJECTED listing was fixed OR a new PENDING custom category/subcategory was added
        if (website.status === 'REJECTED' || hasPendingCategory) {
            website.status = 'PENDING_VERIFICATION';
            website.isVerified = false;
            website.verifiedAt = null;
            website.adminReviewNotes = null;
        }

        await website.save();

        return formatSellerUnifiedWebsite(website.toObject());
    }

    // 2. Warna slug ya websiteId se parent Website dhundh kar sellerId + websiteId se WebsiteListing update karein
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

    if (secondaryListing && parentWebsite) {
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

        for (const field of allowedOfferFields) {
            if (updateData[field] !== undefined) {
                secondaryListing[field] = updateData[field];
            }
        }

        if (secondaryListing.status === 'REJECTED') {
            secondaryListing.status = 'PENDING_VERIFICATION';
            secondaryListing.isVerified = false;
            secondaryListing.verifiedAt = null;
            secondaryListing.adminReviewNotes = null;
        }

        await secondaryListing.save();

        return formatSellerUnifiedWebsite(secondaryListing.toObject(), parentWebsite);
    }

    throw ApiError(404, 'Website listing not found');
};

const getSellerWebsiteDetailsById = async (sellerId, identifier) => {
    const cleanIdentifier = String(identifier).trim();
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(cleanIdentifier);
    const websiteLookup = isObjectId
        ? { _id: cleanIdentifier }
        : { slug: cleanIdentifier.toLowerCase() };

    // 1. Pehle sellerId + (slug ya websiteId) se Primary Website check karein
    const website = await Website.findOne({
        ...websiteLookup,
        sellerId
    })
        .select('-isInhouse -showOnLandingPage -thumbnail -__v')
        .lean();

    if (website) {
        return formatSellerUnifiedWebsite(website);
    }

    // 2. Warna slug ya websiteId se parent Website dhundh kar sellerId + websiteId se WebsiteListing return karein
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

    if (secondaryListing && parentWebsite) {
        return formatSellerUnifiedWebsite(secondaryListing, parentWebsite);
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

            // Commercial Details & Pitch
            price: validatedData.price,
            contentWritingPrice: validatedData.contentWritingPrice ?? 0,
            linkInsertionPrice: validatedData.linkInsertionPrice ?? null,
            turnaroundDays: validatedData.turnaroundDays ?? 3,
            maxLinksAllowed: validatedData.maxLinksAllowed ?? 2,
            linkType: validatedData.linkType ?? 'DoFollow',
            samplePostUrl: validatedData.samplePostUrl ?? null,
            description: validatedData.description ?? null,

            // In-House & Landing Page Showcase Flags + Cloudinary Image
            thumbnail: thumbnailUrl,
            isInhouse: true,
            showOnLandingPage: validatedData.showOnLandingPage ?? false,

            // Restricted Niche Acceptance Flags
            allowAdult: validatedData.allowAdult ?? false,
            allowGambling: validatedData.allowGambling ?? false,
            allowCasinoBetting: validatedData.allowCasinoBetting ?? false,

            // SEO Metrics & Traffic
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

            // Directly Verified & Active on Creation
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

    const { countries, languages, categories, ...cleanUpdateData } = updateData;

    try {
        if (categories) {
            cleanUpdateData.categories = await validateAndNormalizeCategoryGroups(categories);
        }

        if (countries) {
            const resolvedCountries = await validateAndNormalizeCountries(countries);
            cleanUpdateData.country = resolvedCountries.country;
            cleanUpdateData.otherCountries = resolvedCountries.otherCountries;
            cleanUpdateData.otherCountriesCount = resolvedCountries.otherCountriesCount;
        }

        if (languages) {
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

    try {
        Object.assign(existingWebsite, cleanUpdateData);
        await existingWebsite.save();

        if (newThumbnailUrl && oldThumbnailUrl) {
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
    updateSellerWebsiteById,
    getSellerWebsiteDetailsById,
    createInhouseWebsiteByAdmin,
    getAdminInhouseWebsitesList,
    updateInhouseWebsiteByAdmin,
    deleteInhouseWebsiteByAdmin,
    getPublicSellerProfileBySlug
};