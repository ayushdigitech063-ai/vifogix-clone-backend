const express = require('express');
const router = express.Router();

const {
    checkDomainStats,
    createSingleListing,
    uploadBulkCsvListings,
    getMyListings,
    updateMyListing,
    getMyWebsiteDetails,
    submitWebsitePlacementRequest
} = require('../controllers/seller/website.controller');

const {
    submitWebsiteListing,
    getMyWebsiteListings,
    getMyWebsiteListingById,
    updateMyWebsiteListing
} = require('../controllers/seller/websiteListing.controller');
const {
    createWebsiteListingSchema,
    updateWebsiteListingSchema,
    listMyWebsiteListingsQuerySchema,
    websiteListingIdParamSchema
} = require('../validations/websiteListing.validation');

const {
    getApprovedCategories,
    getApprovedSubCategoriesByCategory,
    requestCategoryOrSubCategories,
    getSellerCategoryRequests
} = require('../controllers/category.controller');

const {
    addPressRelease,
    getMyPressReleases,
    getSingleMyPressRelease,
    updateMyPressRelease,
    deleteMyPressRelease
} = require('../controllers/seller/pressRelease.controller');

const {
    createPressReleaseSchema,
    updatePressReleaseSchema,
    prSlugParamSchema
} = require('../validations/pressRelease.validation');

const {
    sellerRequestCategorySchema,
    getSubCategoriesByCategoryQuerySchema
} = require('../validations/category.validation');

const { verifyJWT } = require('../middlewares/auth.middleware');
const { authorizeRoles } = require('../middlewares/rbac.middleware');
const validate = require('../middlewares/validate.middleware');
const { USER_ROLES } = require('../constants/roles.constant');
const { uploadCsv } = require('../middlewares/csvUpload.middleware');

const {
    addWebsiteSchema,
    checkDomainQuerySchema,
    listWebsitesQuerySchema,
    updateWebsiteSchema,
    websiteSlugParamSchema,
    sellerPlacementRequestSchema
} = require('../validations/website.validation');

// Dynamic Approved Categories & SubCategories (Same purane URLs, ab DB-driven)
router.get('/categories', getApprovedCategories);
router.get(
    '/subcategories',
    validate(getSubCategoriesByCategoryQuerySchema),
    getApprovedSubCategoriesByCategory
);

// Protected Seller Routes
router.use(verifyJWT, authorizeRoles(USER_ROLES.SELLER));

// Seller Custom Category & SubCategory Requests
router.post(
    '/categories/request',
    validate(sellerRequestCategorySchema),
    requestCategoryOrSubCategories
);
router.get('/categories/my-requests', getSellerCategoryRequests);

// Website Listings Management
router.get('/check-domain', validate(checkDomainQuerySchema), checkDomainStats);
router.post('/websites', validate(addWebsiteSchema), createSingleListing);
router.post('/websites/bulk-csv', uploadCsv.single('file'), uploadBulkCsvListings);
router.get('/websites', validate(listWebsitesQuerySchema), getMyListings);
router.patch('/websites/:slug', validate(updateWebsiteSchema), updateMyListing);
router.get('/websites/:slug', validate(websiteSlugParamSchema), getMyWebsiteDetails);
router.post(
    '/websites/:slug/placement-request',
    validate(sellerPlacementRequestSchema),
    submitWebsitePlacementRequest
);

// Press Release Management (Seller Only - Slug Based)
router.post('/press-releases', validate(createPressReleaseSchema), addPressRelease);
router.get('/press-releases', getMyPressReleases);
router.get('/press-releases/:slug', validate(prSlugParamSchema), getSingleMyPressRelease);
router.patch('/press-releases/:slug', validate(updatePressReleaseSchema), updateMyPressRelease);
router.delete('/press-releases/:slug', validate(prSlugParamSchema), deleteMyPressRelease);

// Competing Website Listings Management (Proposals on Already-Listed Domains)
router.post(
    '/websites/:slug/listings',
    validate(createWebsiteListingSchema),
    submitWebsiteListing
);
router.get('/listings', validate(listMyWebsiteListingsQuerySchema), getMyWebsiteListings);
router.get('/listings/:listingId', validate(websiteListingIdParamSchema), getMyWebsiteListingById);
router.patch('/listings/:listingId', validate(updateWebsiteListingSchema), updateMyWebsiteListing);

module.exports = router;