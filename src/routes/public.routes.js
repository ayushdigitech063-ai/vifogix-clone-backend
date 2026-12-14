const express = require('express');
const router = express.Router();

// Controllers
const { fetchFooter } = require('../controllers/admin/footer.controller');
const {
    getMarketplaceListings,
    getPublicWebsiteDetails,
    getPublicInhouseWebsites,
    getPublicSellerProfile
} = require('../controllers/seller/website.controller');
const {
    listPublicPackages,
    getPublicPackageDetails,
    getCalculatedPackagePrice
} = require('../controllers/admin/package.controller');

const {
    getPublicPressReleases,
    getSinglePublicPressRelease
} = require('../controllers/seller/pressRelease.controller');

const {
    getPortfolioCategories,
    getPublicPortfolioList,
    getPublicPortfolioDetails
} = require('../controllers/portfolio.controller');
const { portfolioSlugParamSchema } = require('../validations/portfolio.validation');
const { getLanguagesDropdown } = require('../controllers/admin/language.controller');
const { getCountriesDropdown } = require('../controllers/admin/country.controller');

// Middlewares & Validations
const validate = require('../middlewares/validate.middleware');
const { prSlugParamSchema } = require('../validations/pressRelease.validation');
const {
    listWebsitesQuerySchema,
    publicWebsiteDetailsQuerySchema,
    publicInhouseQuerySchema
} = require('../validations/website.validation');
const {
    packageSlugParamSchema,
    calculatePackagePriceSchema
} = require('../validations/package.validation');

// 1. Footer Data
router.get('/footer', fetchFooter);

// 2. Public Website Marketplace
router.get('/marketplace', validate(listWebsitesQuerySchema), getMarketplaceListings);
router.get('/marketplace/:slug', validate(publicWebsiteDetailsQuerySchema), getPublicWebsiteDetails);
router.get('/inhouse-websites', validate(publicInhouseQuerySchema), getPublicInhouseWebsites);
router.get('/sellers/:slug', getPublicSellerProfile);

// 3. Public SEO Packages & Live Add-On Price Calculator
router.get('/packages', listPublicPackages);
router.get('/packages/:slug', validate(packageSlugParamSchema), getPublicPackageDetails);
router.post('/packages/:slug/calculate-price', validate(calculatePackagePriceSchema), getCalculatedPackagePrice);

// 4. Public Press Releases (Slug Based)
router.get('/press-releases', getPublicPressReleases);
router.get('/press-releases/:slug', validate(prSlugParamSchema), getSinglePublicPressRelease);

// 5. Public Dropdowns (Active Languages & Countries for Seller Form & Marketplace Filters)
router.get('/languages', getLanguagesDropdown);
router.get('/countries', getCountriesDropdown);

// 6. Portfolio
router.get('/portfolio/categories', getPortfolioCategories);
router.get('/portfolio', getPublicPortfolioList);
router.get('/portfolio/:slug', validate(portfolioSlugParamSchema), getPublicPortfolioDetails);

module.exports = router;