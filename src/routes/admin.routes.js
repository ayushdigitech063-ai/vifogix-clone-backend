const express = require('express');
const router = express.Router();
const { upload } = require('../middlewares/multer.middleware');
const {
    login,
    refreshAccessToken,
    logout,
    listAllUsers,
    getUserDetails,
    updateUserStatus,
    removeUser
} = require('../controllers/admin/auth.controller');

const {
    listInquiries,
    getInquiryDetails,
    updateInquiry,
    removeInquiry
} = require('../controllers/contact.controller');

const {
    getAdminPortfolioList,
    getAdminPortfolioDetails,
    createPortfolio,
    modifyPortfolio,
    removePortfolio,
    updatePortfolioStatus
} = require('../controllers/portfolio.controller');

const {
    modifyFooter
} = require('../controllers/admin/footer.controller');

const {
    getAllWebsitesForAdmin,
    getWebsiteDetailsForAdmin,
    updateWebsiteVerificationStatus,
    getWebsitePlacementRequestsForAdmin,
    handleReviewWebsitePlacementRequest,
    getWebsiteManageDetailsForAdmin,
    updateWebsiteOffersRanking,
    createInhouseWebsite,
    getAdminInhouseWebsites,
    updateInhouseWebsite,
    deleteInhouseWebsite
} = require('../controllers/seller/website.controller');

const {
    createPackage,
    listManagedPackages,
    getManagedPackage,
    modifyPackage,
    removePackage,
    changePackageStatus,
    reviewPackageVerification
} = require('../controllers/admin/package.controller');

const {
    adminCreateCategory,
    adminAddSubCategories,
    adminListCategories,
    adminReviewCategory,
    adminReviewSubCategory,
    adminUpdateCategory
} = require('../controllers/category.controller');

const {
    createLanguage,
    bulkCreateLanguages,
    listLanguages,
    updateLanguage
} = require('../controllers/admin/language.controller');

const {
    createCountry,
    bulkCreateCountries,
    listCountries,
    updateCountry
} = require('../controllers/admin/country.controller');

const {
    adminListWebsitesQuerySchema,
    websiteSlugParamSchema,
    adminReviewWebsiteSchema,
    adminPlacementRequestsQuerySchema,
    adminReviewPlacementRequestSchema,
    adminUpdateWebsiteOffersRankingSchema,
    adminCreateInhouseWebsiteSchema,
    adminUpdateInhouseWebsiteSchema
} = require('../validations/website.validation');

const {
    updateFooterSchema
} = require('../validations/footer.validation');

const {
    createPackageSchema,
    updatePackageSchema,
    packageSlugParamSchema,
    togglePackageStatusSchema,
    reviewPackageSchema,
    listPackagesQuerySchema
} = require('../validations/package.validation');

const {
    adminCreateLanguageSchema,
    adminBulkCreateLanguagesSchema,
    adminUpdateLanguageSchema,
    adminListLanguagesQuerySchema
} = require('../validations/language.validation');

const {
    adminCreateCountrySchema,
    adminBulkCreateCountriesSchema,
    adminUpdateCountrySchema,
    adminListCountriesQuerySchema
} = require('../validations/country.validation');

const {
    getAllPressReleasesAdmin,
    getSinglePressReleaseAdmin,
    reviewPressReleaseStatus
} = require('../controllers/seller/pressRelease.controller');

const {
    adminGetWebsiteListings,
    adminReviewWebsiteListing
} = require('../controllers/seller/websiteListing.controller');

const {
    adminListWebsiteListingsQuerySchema,
    adminReviewWebsiteListingSchema
} = require('../validations/websiteListing.validation');

const {
    reviewPressReleaseStatusSchema,
    prSlugParamSchema
} = require('../validations/pressRelease.validation');

const {
    adminCreateCategorySchema,
    adminAddSubCategoriesSchema,
    adminUpdateCategorySchema,
    adminReviewCategorySchema,
    adminReviewSubCategorySchema,
    adminListCategoriesQuerySchema
} = require('../validations/category.validation');

// Middlewares
const validate = require('../middlewares/validate.middleware');
const { loginLimiter } = require('../middlewares/rateLimiter.middleware');
const { verifyJWT } = require('../middlewares/auth.middleware');
const { authorizeRoles } = require('../middlewares/rbac.middleware');
const { USER_ROLES } = require('../constants/roles.constant');

// Validations
const {
    loginSchema,
    listUsersQuerySchema,
    userIdParamSchema,
    updateUserStatusSchema
} = require('../validations/auth.validation');
const {
    createPortfolioSchema,
    updatePortfolioSchema,
    portfolioIdentifierParamSchema,
    togglePortfolioStatusSchema
} = require('../validations/portfolio.validation');

// Cookie-based & Public Auth Routes (verifyJWT ke upar)
router.post('/auth/login', loginLimiter, validate(loginSchema), login);
router.post('/auth/refresh-token', refreshAccessToken);
router.post('/auth/logout', logout);

// Protected Admin Routes
router.use(verifyJWT, authorizeRoles(USER_ROLES.ADMIN));

router.get('/profile', (req, res) => {
    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: 'Admin profile fetched successfully',
        data: {
            user: req.user
        }
    });
});

// Platform user and seller management
router.get('/users', validate(listUsersQuerySchema), listAllUsers);
router.get('/users/:userId', validate(userIdParamSchema), getUserDetails);
router.patch('/users/:userId/status', validate(updateUserStatusSchema), updateUserStatus);
router.delete('/users/:userId', validate(userIdParamSchema), removeUser);

// Contact section
router.get('/contacts', listInquiries);
router.get('/contacts/:contactId', getInquiryDetails);
router.patch('/contacts/:contactId', updateInquiry);
router.delete('/contacts/:contactId', removeInquiry);

// Portfolio Management
router.get('/portfolio', getAdminPortfolioList);
router.get('/portfolio/:identifier', validate(portfolioIdentifierParamSchema), getAdminPortfolioDetails);
router.post('/portfolio', upload.single('thumbnail'), validate(createPortfolioSchema), createPortfolio);
router.patch('/portfolio/:identifier', upload.single('thumbnail'), validate(updatePortfolioSchema), modifyPortfolio);
router.delete('/portfolio/:identifier', validate(portfolioIdentifierParamSchema), removePortfolio);
router.patch(
    '/portfolio/:identifier/status',
    validate(togglePortfolioStatusSchema),
    updatePortfolioStatus
);

// Dynamic Category & SubCategory Management & Verification Section
router.get('/categories', validate(adminListCategoriesQuerySchema), adminListCategories);
router.post('/categories', validate(adminCreateCategorySchema), adminCreateCategory);
router.patch('/categories/:categoryId', validate(adminUpdateCategorySchema), adminUpdateCategory);
router.post(
    '/categories/:categoryId/subcategories',
    validate(adminAddSubCategoriesSchema),
    adminAddSubCategories
);
router.patch(
    '/categories/:categoryId/review',
    validate(adminReviewCategorySchema),
    adminReviewCategory
);
router.patch(
    '/categories/:categoryId/subcategories/:subCategoryId/review',
    validate(adminReviewSubCategorySchema),
    adminReviewSubCategory
);

// Admin Website Listing & Verification Section (Seller Websites + Placement Requests + Master Ranking)
router.get('/websites', validate(adminListWebsitesQuerySchema), getAllWebsitesForAdmin);
router.get(
    '/websites/placement-requests',
    validate(adminPlacementRequestsQuerySchema),
    getWebsitePlacementRequestsForAdmin
);
router.patch(
    '/websites/placement-requests/:offerId',
    validate(adminReviewPlacementRequestSchema),
    handleReviewWebsitePlacementRequest
);
router.get('/websites/:slug/manage', validate(websiteSlugParamSchema), getWebsiteManageDetailsForAdmin);
router.patch(
    '/websites/:slug/offers-ranking',
    validate(adminUpdateWebsiteOffersRankingSchema),
    updateWebsiteOffersRanking
);
router.get('/websites/:slug', validate(websiteSlugParamSchema), getWebsiteDetailsForAdmin);
router.patch('/websites/:slug/review', validate(adminReviewWebsiteSchema), updateWebsiteVerificationStatus);

// Admin Dedicated In-House Websites Management Section (Auto-Verified + Cloudinary Thumbnail)
router.get('/inhouse-websites', validate(adminListWebsitesQuerySchema), getAdminInhouseWebsites);
router.post(
    '/inhouse-websites',
    upload.single('thumbnail'),
    validate(adminCreateInhouseWebsiteSchema),
    createInhouseWebsite
);
router.patch(
    '/inhouse-websites/:slug',
    upload.single('thumbnail'),
    validate(adminUpdateInhouseWebsiteSchema),
    updateInhouseWebsite
);
router.delete(
    '/inhouse-websites/:slug',
    validate(websiteSlugParamSchema),
    deleteInhouseWebsite
);

// Footer Management Section (Admin Only Update)
router.patch('/footer', validate(updateFooterSchema), modifyFooter);

// Admin Package Management & Verification Section
router.post('/packages', validate(createPackageSchema), createPackage);
router.get('/packages', validate(listPackagesQuerySchema), listManagedPackages);
router.get('/packages/:slug', validate(packageSlugParamSchema), getManagedPackage);
router.patch('/packages/:slug', validate(updatePackageSchema), modifyPackage);
router.patch('/packages/:slug/status', validate(togglePackageStatusSchema), changePackageStatus);
router.patch('/packages/:slug/review', validate(reviewPackageSchema), reviewPackageVerification);
router.delete('/packages/:slug', validate(packageSlugParamSchema), removePackage);

// Press Releases Section (Slug Based)
router.get('/press-releases', getAllPressReleasesAdmin);
router.get('/press-releases/:slug', validate(prSlugParamSchema), getSinglePressReleaseAdmin);
router.patch('/press-releases/:slug/status', validate(reviewPressReleaseStatusSchema), reviewPressReleaseStatus);

// Dynamic Countries Management Section (Admin Only)
router.get('/countries', validate(adminListCountriesQuerySchema), listCountries);
router.post('/countries', validate(adminCreateCountrySchema), createCountry);
router.post('/countries/bulk', validate(adminBulkCreateCountriesSchema), bulkCreateCountries);
router.patch('/countries/:countryId', validate(adminUpdateCountrySchema), updateCountry);

// Dynamic Languages Management Section (Admin Only)
router.get('/languages', validate(adminListLanguagesQuerySchema), listLanguages);
router.post('/languages', validate(adminCreateLanguageSchema), createLanguage);
router.post('/languages/bulk', validate(adminBulkCreateLanguagesSchema), bulkCreateLanguages);
router.patch('/languages/:languageId', validate(adminUpdateLanguageSchema), updateLanguage);

// Admin Competing Website Listings (Offers/Proposals) Moderation Section
router.get(
    '/website-listings',
    validate(adminListWebsiteListingsQuerySchema),
    adminGetWebsiteListings
);
router.patch(
    '/website-listings/:listingId/review',
    validate(adminReviewWebsiteListingSchema),
    adminReviewWebsiteListing
);

module.exports = router;