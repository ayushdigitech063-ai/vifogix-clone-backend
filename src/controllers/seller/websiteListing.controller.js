const asyncHandler = require('../../utils/asyncHandler');
const ApiResponse = require('../../utils/ApiResponse');
const websiteListingService = require('../../services/websiteListing.service');

// Seller: Submit a competing listing on an existing domain
const submitWebsiteListing = asyncHandler(async (req, res) => {
    const result = await websiteListingService.createWebsiteListing(
        req.user._id,
        req.params.slug,
        req.body
    );

    return res
        .status(201)
        .json(
            new ApiResponse(
                201,
                result,
                'Competing website listing submitted successfully and is pending admin verification'
            )
        );
});

// Seller: Get own competing listings
const getMyWebsiteListings = asyncHandler(async (req, res) => {
    const result = await websiteListingService.getSellerWebsiteListings(
        req.user._id,
        req.query
    );

    return res
        .status(200)
        .json(new ApiResponse(200, result, 'Your website listings fetched successfully'));
});

// Seller: Get single competing listing details
const getMyWebsiteListingById = asyncHandler(async (req, res) => {
    const listing = await websiteListingService.getSellerWebsiteListingById(
        req.user._id,
        req.params.listingId
    );

    return res
        .status(200)
        .json(new ApiResponse(200, { listing }, 'Website listing details fetched successfully'));
});

// Seller: Update own competing listing
const updateMyWebsiteListing = asyncHandler(async (req, res) => {
    const listing = await websiteListingService.updateSellerWebsiteListing(
        req.user._id,
        req.params.listingId,
        req.body
    );

    return res
        .status(200)
        .json(new ApiResponse(200, { listing }, 'Website listing updated successfully'));
});

// Admin: Get all competing listings
const adminGetWebsiteListings = asyncHandler(async (req, res) => {
    const result = await websiteListingService.getAdminWebsiteListings(req.query);

    return res
        .status(200)
        .json(new ApiResponse(200, result, 'Website listings fetched successfully'));
});

// Admin: Review / verify competing listing
const adminReviewWebsiteListing = asyncHandler(async (req, res) => {
    const listing = await websiteListingService.adminReviewWebsiteListing(
        req.params.listingId,
        req.body
    );

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                { listing },
                `Website listing status updated to ${listing.status}`
            )
        );
});

module.exports = {
    submitWebsiteListing,
    getMyWebsiteListings,
    getMyWebsiteListingById,
    updateMyWebsiteListing,
    adminGetWebsiteListings,
    adminReviewWebsiteListing
};