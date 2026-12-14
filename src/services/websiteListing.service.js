const Website = require('../models/website.model');
const WebsiteListing = require('../models/websiteListing.model');
const ApiError = require('../utils/ApiError');

const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildWebsiteIdentifierQuery = (identifier) => {
    const clean = String(identifier).trim();
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(clean);
    return isObjectId ? { _id: clean } : { slug: clean.toLowerCase() };
};

// Helper: Re-index Sponsored slots (1..3) sequentially if a sponsored listing is deactivated
const reindexDomainSponsors = async (websiteId) => {
    const [masterDoc, listingDocs] = await Promise.all([
        Website.findById(websiteId).select('_id isSponsored sponsoredOrder createdAt'),
        WebsiteListing.find({ websiteId }).select('_id isSponsored sponsoredOrder createdAt')
    ]);

    if (!masterDoc) return;

    const allDocs = [masterDoc, ...listingDocs];
    const sponsoredItems = allDocs
        .filter((d) => d.isSponsored)
        .sort(
            (a, b) =>
                (Number(a.sponsoredOrder) || 99) - (Number(b.sponsoredOrder) || 99) ||
                new Date(a.createdAt) - new Date(b.createdAt)
        );

    sponsoredItems.forEach((doc, idx) => {
        if (idx < 3) {
            doc.isSponsored = true;
            doc.sponsoredOrder = idx + 1;
        } else {
            doc.isSponsored = false;
            doc.sponsoredOrder = null;
        }
    });

    for (const doc of allDocs) {
        if (!doc.isSponsored && doc.sponsoredOrder !== null) {
            doc.sponsoredOrder = null;
        }
    }

    await Promise.all([
        masterDoc.save(),
        ...listingDocs.map((doc) => doc.save())
    ]);
};

// 1. Seller: Submit a competing listing on an already-registered domain
const createWebsiteListing = async (sellerId, websiteIdentifier, listingData) => {
    const website = await Website.findOne(buildWebsiteIdentifierQuery(websiteIdentifier))
        .select('_id domain slug sellerId status isVerified')
        .lean();

    if (!website) {
        throw ApiError(404, 'Website not found. Please register it as a new website first.');
    }

    if (website.status === 'REJECTED' || website.status === 'SUSPENDED') {
        throw ApiError(
            400,
            `Cannot submit a competing listing because '${website.domain}' is currently ${website.status.toLowerCase()}.`
        );
    }

    if (String(website.sellerId) === String(sellerId)) {
        throw ApiError(
            409,
            `You have already registered an offer for '${website.domain}'. Please update your existing website offer instead.`
        );
    }

    const existingListing = await WebsiteListing.findOne({
        websiteId: website._id,
        sellerId
    }).lean();

    if (existingListing) {
        throw ApiError(
            409,
            `You have already submitted a competing listing for '${website.domain}'. You can update your existing listing instead.`
        );
    }

    const newListing = await WebsiteListing.create({
        websiteId: website._id,
        sellerId,
        price: listingData.price,
        contentWritingPrice: listingData.contentWritingPrice ?? 0,
        linkInsertionPrice: listingData.linkInsertionPrice ?? null,
        turnaroundDays: listingData.turnaroundDays ?? 3,
        maxLinksAllowed: listingData.maxLinksAllowed ?? 2,
        linkType: listingData.linkType ?? 'DoFollow',
        samplePostUrl: listingData.samplePostUrl ?? null,
        description: listingData.description ?? null,
        allowAdult: listingData.allowAdult ?? false,
        allowGambling: listingData.allowGambling ?? false,
        allowCasinoBetting: listingData.allowCasinoBetting ?? false,
        isVerified: false,
        status: 'PENDING_VERIFICATION'
    });

    return {
        listing: newListing,
        website: {
            _id: website._id,
            domain: website.domain,
            slug: website.slug
        }
    };
};

// 2. Seller: List all own competing listings
const getSellerWebsiteListings = async (sellerId, { page = 1, limit = 10, status, search }) => {
    const filter = { sellerId };

    if (status) {
        filter.status = status;
    }

    if (search) {
        const matchingWebsiteIds = await Website.find({
            domain: { $regex: escapeRegex(search), $options: 'i' }
        }).distinct('_id');

        filter.websiteId = { $in: matchingWebsiteIds };
    }

    const skip = (page - 1) * limit;

    const [listings, total] = await Promise.all([
        WebsiteListing.find(filter)
            .populate(
                'websiteId',
                'domain slug categories country otherCountriesCount languages mozDA ahrefsDR semrushAS monthlyTraffic status isVerified'
            )
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        WebsiteListing.countDocuments(filter)
    ]);

    return {
        listings,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
        }
    };
};

// 3. Seller: Get single competing listing details by ID
const getSellerWebsiteListingById = async (sellerId, listingId) => {
    const listing = await WebsiteListing.findOne({
        _id: listingId,
        sellerId
    })
        .populate(
            'websiteId',
            'domain slug categories country otherCountries otherCountriesCount languages mozDA ahrefsDR semrushAS monthlyTraffic status isVerified'
        )
        .select('-__v')
        .lean();

    if (!listing) {
        throw ApiError(404, 'Website listing offer not found');
    }

    return listing;
};

// 4. Seller: Update own competing listing
const updateSellerWebsiteListing = async (sellerId, listingId, updateData) => {
    const listing = await WebsiteListing.findOne({
        _id: listingId,
        sellerId
    });

    if (!listing) {
        throw ApiError(404, 'Website listing offer not found');
    }

    if (listing.status === 'SUSPENDED') {
        throw ApiError(403, 'Suspended listing offers cannot be edited. Please contact support.');
    }

    for (const [key, value] of Object.entries(updateData)) {
        if (value !== undefined) {
            listing[key] = value;
        }
    }

    const wasSponsored = Boolean(listing.isSponsored);

    // Re-submit for verification if a previously rejected listing was updated
    if (listing.status === 'REJECTED') {
        listing.status = 'PENDING_VERIFICATION';
        listing.isVerified = false;
        listing.verifiedAt = null;
        listing.adminReviewNotes = null;
        listing.isSponsored = false;
        listing.sponsoredOrder = null;
    }

    await listing.save();

    if (wasSponsored && listing.status !== 'ACTIVE' && listing.websiteId) {
        await reindexDomainSponsors(listing.websiteId);
    }

    return listing;
};

// 5. Admin: List all competing listings with status summary
const getAdminWebsiteListings = async ({
    page = 1,
    limit = 10,
    status,
    websiteId,
    sellerId,
    search
}) => {
    const filter = {};

    if (status) filter.status = status;
    if (websiteId) filter.websiteId = websiteId;
    if (sellerId) filter.sellerId = sellerId;

    if (search) {
        const matchingWebsiteIds = await Website.find({
            domain: { $regex: escapeRegex(search), $options: 'i' }
        }).distinct('_id');

        filter.websiteId = { $in: matchingWebsiteIds };
    }

    const skip = (page - 1) * limit;

    const [listings, total, statusBreakdown] = await Promise.all([
        WebsiteListing.find(filter)
            .populate('websiteId', 'domain slug categories mozDA ahrefsDR status isVerified')
            .populate('sellerId', 'name email role status isDeleted')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        WebsiteListing.countDocuments(filter),
        WebsiteListing.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }])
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
        listings,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
        }
    };
};

// 6. Admin: Review & verify a competing listing
const adminReviewWebsiteListing = async (listingId, { status, adminReviewNotes }) => {
    const listing = await WebsiteListing.findById(listingId).populate(
        'websiteId',
        'domain status isVerified'
    );

    if (!listing) {
        throw ApiError(404, 'Website listing offer not found');
    }

    const wasSponsored = Boolean(listing.isSponsored);

    if (status === 'ACTIVE') {
        if (!listing.websiteId || listing.websiteId.status !== 'ACTIVE' || !listing.websiteId.isVerified) {
            throw ApiError(
                400,
                'Cannot activate this listing offer until the master website is verified and active.'
            );
        }
        listing.isVerified = true;
        listing.verifiedAt = new Date();
    } else {
        listing.isVerified = false;
        listing.isSponsored = false;
        listing.sponsoredOrder = null;
    }

    listing.status = status;
    if (adminReviewNotes !== undefined) {
        listing.adminReviewNotes = adminReviewNotes;
    }

    await listing.save();

    if (wasSponsored && status !== 'ACTIVE' && listing.websiteId?._id) {
        await reindexDomainSponsors(listing.websiteId._id);
    }

    return listing;
};

module.exports = {
    createWebsiteListing,
    getSellerWebsiteListings,
    getSellerWebsiteListingById,
    updateSellerWebsiteListing,
    getAdminWebsiteListings,
    adminReviewWebsiteListing
};