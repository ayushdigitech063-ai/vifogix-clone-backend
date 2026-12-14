const asyncHandler = require('../../utils/asyncHandler');
const ApiError = require('../../utils/ApiError');
const { WEBSITE_CATEGORIES, VALID_CATEGORY_NAMES } = require('../../constants/category.constant');
const {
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
} = require('../../services/website.service');

const getMainCategories = asyncHandler(async (req, res) => {
    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Main categories fetched successfully',
        data: {
            categories: VALID_CATEGORY_NAMES
        }
    });
});

const getSubCategoriesByCategory = asyncHandler(async (req, res) => {
    const { category } = req.query;

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: `Subcategories for '${category}' fetched successfully`,
        data: {
            category,
            subCategories: WEBSITE_CATEGORIES[category] || []
        }
    });
});

const checkDomainStats = asyncHandler(async (req, res) => {
    const stats = await getDomainRegistrationHistory(req.query.domain);

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Domain stats fetched successfully',
        data: stats
    });
});

const createSingleListing = asyncHandler(async (req, res) => {
    if (!req.user?._id) {
        throw ApiError(401, 'Unauthorized seller access');
    }

    const { website, domainStats } = await addSingleWebsite(req.user._id, req.body);

    return res.status(201).json({
        success: true,
        statusCode: 201,
        message: 'Website registered successfully and submitted for Admin verification.',
        data: { website, domainStats }
    });
});

const uploadBulkCsvListings = asyncHandler(async (req, res) => {
    if (!req.user?._id) {
        throw ApiError(401, 'Unauthorized seller access');
    }

    if (!req.file?.path) {
        throw ApiError(400, 'Please upload a valid .csv file', [
            { field: 'file', message: 'CSV file is required' }
        ]);
    }

    const result = await processBulkCsvUpload(req.user._id, req.file.path);

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Bulk CSV websites processed successfully',
        data: result
    });
});

const getMyListings = asyncHandler(async (req, res) => {
    if (!req.user?._id) {
        throw ApiError(401, 'Unauthorized seller access');
    }

    const data = await getSellerWebsitesList(req.user._id, req.query);

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Your website listings retrieved successfully',
        data
    });
});

const getMarketplaceListings = asyncHandler(async (req, res) => {
    const data = await getPublicMarketplaceList(req.query);

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Marketplace websites retrieved successfully',
        data
    });
});

const getPublicInhouseWebsites = asyncHandler(async (req, res) => {
    const data = await getPublicInhouseWebsitesList(req.query);

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'In-house websites fetched successfully',
        data
    });
});

const getAllWebsitesForAdmin = asyncHandler(async (req, res) => {
    const data = await getAdminWebsitesList(req.query);

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Admin website listings fetched successfully',
        data
    });
});

const getWebsiteDetailsForAdmin = asyncHandler(async (req, res) => {
    const website = await getAdminWebsiteById(req.params.slug || req.params.websiteId);

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Website details fetched successfully',
        data: website
    });
});

const updateWebsiteVerificationStatus = asyncHandler(async (req, res) => {
    const updatedWebsite = await reviewAndVerifyWebsite(
        req.params.slug || req.params.websiteId,
        req.body
    );

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: `Website status updated to ${updatedWebsite.status} successfully`,
        data: updatedWebsite
    });
});

const getPublicWebsiteDetails = asyncHandler(async (req, res) => {
    const website = await getPublicWebsiteDetailsById(
        req.params.slug || req.params.websiteId,
        req.query
    );

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Website details fetched successfully',
        data: { website }
    });
});

// Seller: Request Sponsored or Top Buyers Placement
const submitWebsitePlacementRequest = asyncHandler(async (req, res) => {
    if (!req.user?._id) {
        throw ApiError(401, 'Unauthorized seller access');
    }

    const result = await requestWebsitePlacement(
        req.user._id,
        req.params.slug || req.params.websiteId,
        req.body
    );

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: `Placement request (${req.body.requestType}) submitted for Admin approval`,
        data: result
    });
});

// Admin: Get All Seller Placement Requests
const getWebsitePlacementRequestsForAdmin = asyncHandler(async (req, res) => {
    const data = await getAdminWebsitePlacementRequests(req.query);

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Placement requests fetched successfully',
        data
    });
});

// Admin: Approve / Reject Seller Placement Request
const handleReviewWebsitePlacementRequest = asyncHandler(async (req, res) => {
    const result = await reviewWebsitePlacementRequest(req.params.offerId, req.body);

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: `Placement request ${req.body.action === 'APPROVE' ? 'approved' : 'rejected'} successfully`,
        data: result
    });
});

// Admin Master Control: Get Website Details + All Sellers & Placement States
const getWebsiteManageDetailsForAdmin = asyncHandler(async (req, res) => {
    const data = await getAdminWebsiteManageDetails(req.params.slug || req.params.websiteId);

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Website details and all seller offers fetched successfully',
        data
    });
});

// Admin Master Control: Update Sponsored (Max 3), Display Order, Visibility & Offer Status
const updateWebsiteOffersRanking = asyncHandler(async (req, res) => {
    const data = await updateAdminWebsiteOffersRanking(
        req.params.slug || req.params.websiteId,
        req.body
    );

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Website sellers ranking and placement updated successfully',
        data
    });
});

const updateMyListing = asyncHandler(async (req, res) => {
    if (!req.user?._id) {
        throw ApiError(401, 'Unauthorized seller access');
    }

    const website = await updateSellerWebsiteById(
        req.user._id,
        req.params.slug || req.params.websiteId,
        req.body
    );

    const message =
        website.status === 'PENDING_VERIFICATION'
            ? 'Website updated and submitted for verification.'
            : 'Website updated successfully.';

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message,
        data: { website }
    });
});

const getMyWebsiteDetails = asyncHandler(async (req, res) => {
    if (!req.user?._id) {
        throw ApiError(401, 'Unauthorized seller access');
    }

    const website = await getSellerWebsiteDetailsById(
        req.user._id,
        req.params.slug || req.params.websiteId
    );

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Website details fetched successfully',
        data: { website }
    });
});

// ============================================================================
// ADMIN DEDICATED IN-HOUSE WEBSITE CONTROLLERS
// ============================================================================

const createInhouseWebsite = asyncHandler(async (req, res) => {
    if (!req.user?._id) {
        throw ApiError(401, 'Unauthorized admin access');
    }

    const website = await createInhouseWebsiteByAdmin(
        req.user._id,
        req.body,
        req.file?.path
    );

    return res.status(201).json({
        success: true,
        statusCode: 201,
        message: 'In-house website created and published successfully',
        data: { website }
    });
});

const getAdminInhouseWebsites = asyncHandler(async (req, res) => {
    const data = await getAdminInhouseWebsitesList(req.query);

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Admin in-house websites fetched successfully',
        data
    });
});

const updateInhouseWebsite = asyncHandler(async (req, res) => {
    const website = await updateInhouseWebsiteByAdmin(
        req.params.slug || req.params.websiteId,
        req.body,
        req.file?.path
    );

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'In-house website updated successfully',
        data: { website }
    });
});

const deleteInhouseWebsite = asyncHandler(async (req, res) => {
    await deleteInhouseWebsiteByAdmin(req.params.slug || req.params.websiteId);

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'In-house website and its cloud image deleted successfully',
        data: {}
    });
});

const getPublicSellerProfile = asyncHandler(async (req, res) => {
    const data = await getPublicSellerProfileBySlug(req.params.slug, req.query);

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Seller public profile fetched successfully',
        data
    });
});

module.exports = {
    getMainCategories,
    getSubCategoriesByCategory,
    checkDomainStats,
    createSingleListing,
    uploadBulkCsvListings,
    getMyListings,
    getMarketplaceListings,
    getPublicInhouseWebsites,
    getAllWebsitesForAdmin,
    getWebsiteDetailsForAdmin,
    updateWebsiteVerificationStatus,
    getPublicWebsiteDetails,
    submitWebsitePlacementRequest,
    getWebsitePlacementRequestsForAdmin,
    handleReviewWebsitePlacementRequest,
    getWebsiteManageDetailsForAdmin,
    updateWebsiteOffersRanking,
    updateMyListing,
    getMyWebsiteDetails,
    createInhouseWebsite,
    getAdminInhouseWebsites,
    updateInhouseWebsite,
    deleteInhouseWebsite,
    getPublicSellerProfile
};