const categoryService = require('../services/category.service');
const asyncHandlerImport = require('../utils/asyncHandler');
const apiResponseImport = require('../utils/ApiResponse');

// Safe import resolution (chahe default export ho ya named export)
const asyncHandler = asyncHandlerImport.asyncHandler || asyncHandlerImport;
const ApiResponse = apiResponseImport.ApiResponse || apiResponseImport;

// ============================================================================
// PUBLIC / DROPDOWN CONTROLLERS
// ============================================================================
const getApprovedCategories = asyncHandler(async (req, res) => {
    const categories = await categoryService.getApprovedCategories();
    return res
        .status(200)
        .json(ApiResponse(200, categories, 'Approved categories fetched successfully'));
});

const getApprovedSubCategoriesByCategory = asyncHandler(async (req, res) => {
    const result = await categoryService.getApprovedSubCategoriesByCategory(req.query.category);
    return res
        .status(200)
        .json(ApiResponse(200, result, 'Approved subcategories fetched successfully'));
});

// ============================================================================
// SELLER CONTROLLERS
// ============================================================================
const requestCategoryOrSubCategories = asyncHandler(async (req, res) => {
    const category = await categoryService.requestCategoryOrSubCategories(req.user._id, req.body);
    return res
        .status(201)
        .json(
            ApiResponse(
                201,
                category,
                'Category/Subcategory request submitted successfully and is awaiting admin approval'
            )
        );
});

const getSellerCategoryRequests = asyncHandler(async (req, res) => {
    const requests = await categoryService.getSellerCategoryRequests(req.user._id);
    return res
        .status(200)
        .json(ApiResponse(200, requests, 'Your category requests fetched successfully'));
});

// ============================================================================
// ADMIN CONTROLLERS
// ============================================================================
const adminCreateCategory = asyncHandler(async (req, res) => {
    const category = await categoryService.adminCreateCategory(req.user._id, req.body);
    return res
        .status(201)
        .json(ApiResponse(201, category, 'Category created and approved successfully'));
});

const adminAddSubCategories = asyncHandler(async (req, res) => {
    const category = await categoryService.adminAddSubCategories(
        req.user._id,
        req.params.categoryId,
        req.body.subCategories
    );
    return res
        .status(200)
        .json(ApiResponse(200, category, 'Subcategories added and approved successfully'));
});

const adminListCategories = asyncHandler(async (req, res) => {
    const result = await categoryService.adminListCategories(req.query);
    return res
        .status(200)
        .json(ApiResponse(200, result, 'Categories fetched successfully'));
});

const adminReviewCategory = asyncHandler(async (req, res) => {
    const result = await categoryService.adminReviewCategory(req.params.categoryId, req.body);
    return res
        .status(200)
        .json(ApiResponse(200, result, 'Category review completed successfully'));
});

const adminReviewSubCategory = asyncHandler(async (req, res) => {
    const category = await categoryService.adminReviewSubCategory(
        req.params.categoryId,
        req.params.subCategoryId,
        req.body
    );
    return res
        .status(200)
        .json(ApiResponse(200, category, 'Subcategory updated successfully'));
});

const adminUpdateCategory = asyncHandler(async (req, res) => {
    const category = await categoryService.adminUpdateCategory(req.params.categoryId, req.body);
    return res
        .status(200)
        .json(ApiResponse(200, category, 'Category updated successfully'));
});

module.exports = {
    getApprovedCategories,
    getApprovedSubCategoriesByCategory,
    requestCategoryOrSubCategories,
    getSellerCategoryRequests,
    adminCreateCategory,
    adminAddSubCategories,
    adminListCategories,
    adminReviewCategory,
    adminReviewSubCategory,
    adminUpdateCategory
};