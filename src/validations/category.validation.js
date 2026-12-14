const { z } = require('zod');

// Reusable Helper: MongoDB ObjectId validation
const objectIdSchema = z
    .string({ required_error: 'ID is required', invalid_type_error: 'ID must be a string' })
    .trim()
    .regex(/^[0-9a-fA-F]{24}$/, 'Invalid MongoDB ObjectId format');

// Reusable Helper: Deduplicated SubCategories array (minimum 1 required when adding subcategories)
const subCategoriesArraySchema = z
    .array(
        z
            .string({ invalid_type_error: 'Subcategory name must be a string' })
            .trim()
            .min(2, 'Subcategory name must be at least 2 characters long')
            .max(80, 'Subcategory name cannot exceed 80 characters'),
        {
            required_error: 'Subcategories list is required',
            invalid_type_error: 'Subcategories must be an array of strings'
        }
    )
    .min(1, 'At least 1 subcategory is required')
    .max(50, 'Cannot add more than 50 subcategories at once')
    .transform((arr) => {
        const seen = new Set();
        const unique = [];
        for (const item of arr) {
            const key = item.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                unique.push(item);
            }
        }
        return unique;
    });

// Reusable Helper: Optional SubCategories array (0 or more subcategories allowed when creating/requesting a new category)
const optionalSubCategoriesArraySchema = z
    .array(
        z
            .string({ invalid_type_error: 'Subcategory name must be a string' })
            .trim()
            .min(2, 'Subcategory name must be at least 2 characters long')
            .max(80, 'Subcategory name cannot exceed 80 characters'),
        {
            invalid_type_error: 'Subcategories must be an array of strings'
        }
    )
    .max(50, 'Cannot add more than 50 subcategories at once')
    .optional()
    .default([])
    .transform((arr) => {
        const seen = new Set();
        const unique = [];
        for (const item of arr) {
            const key = item.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                unique.push(item);
            }
        }
        return unique;
    });

// Reusable Helper: Optional Review Notes
const optionalNotesSchema = z
    .string()
    .trim()
    .max(500, 'Review notes cannot exceed 500 characters')
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null));

// ============================================================================
// 1. ADMIN: Create New Category + Optional SubCategories (Auto-Approved)
// ============================================================================
const adminCreateCategorySchema = z.object({
    body: z
        .object({
            name: z
                .string({ required_error: 'Category name is required' })
                .trim()
                .min(2, 'Category name must be at least 2 characters long')
                .max(80, 'Category name cannot exceed 80 characters'),
            subCategories: optionalSubCategoriesArraySchema,
            isActive: z.boolean().optional().default(true)
        })
        .strict()
});

// ============================================================================
// 2. ADMIN: Add New SubCategories to an Existing Category (Auto-Approved)
// ============================================================================
const adminAddSubCategoriesSchema = z.object({
    params: z.object({
        categoryId: objectIdSchema
    }),
    body: z
        .object({
            subCategories: subCategoriesArraySchema
        })
        .strict()
});

// ============================================================================
// 3. ADMIN: Update Category Name or Active Status
// ============================================================================
const adminUpdateCategorySchema = z.object({
    params: z.object({
        categoryId: objectIdSchema
    }),
    body: z
        .object({
            name: z
                .string()
                .trim()
                .min(2, 'Category name must be at least 2 characters long')
                .max(80, 'Category name cannot exceed 80 characters')
                .optional(),
            isActive: z.boolean().optional()
        })
        .strict()
        .refine((data) => Object.keys(data).length > 0, {
            message: 'At least one field (name or isActive) is required to update'
        })
});

// ============================================================================
// 4. ADMIN: Review Seller-Requested Category & SubCategories
// ============================================================================
const adminReviewCategorySchema = z.object({
    params: z.object({
        categoryId: objectIdSchema
    }),
    body: z
        .object({
            status: z.enum(['APPROVED', 'REJECTED'], {
                required_error: 'Status is required',
                errorMap: () => ({ message: 'Status must be either APPROVED or REJECTED' })
            }),
            approveAllSubCategories: z.boolean().optional().default(false),
            approvedSubCategoryIds: z
                .array(objectIdSchema)
                .transform((arr) => [...new Set(arr)])
                .optional(),
            adminReviewNotes: optionalNotesSchema
        })
        .strict()
        .superRefine((data, ctx) => {
            if (data.status === 'APPROVED') {
                const hasSelectedIds =
                    Array.isArray(data.approvedSubCategoryIds) && data.approvedSubCategoryIds.length > 0;

                if (!data.approveAllSubCategories && !hasSelectedIds) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        path: ['approvedSubCategoryIds'],
                        message:
                            'Set approveAllSubCategories to true or provide at least 1 subcategory ID in approvedSubCategoryIds'
                    });
                }
            }
        })
});

// ============================================================================
// 5. ADMIN: Review Individual SubCategory (Approve / Reject / Toggle Active)
// ============================================================================
const adminReviewSubCategorySchema = z.object({
    params: z.object({
        categoryId: objectIdSchema,
        subCategoryId: objectIdSchema
    }),
    body: z
        .object({
            status: z
                .enum(['APPROVED', 'REJECTED'], {
                    errorMap: () => ({ message: 'Status must be either APPROVED or REJECTED' })
                })
                .optional(),
            isActive: z.boolean().optional(),
            adminReviewNotes: optionalNotesSchema
        })
        .strict()
        .refine((data) => Object.keys(data).length > 0, {
            message: 'At least one field (status, isActive, or adminReviewNotes) is required'
        })
});

// ============================================================================
// 6. SELLER: Request New Category + Optional SubCategories OR New SubCategories in Existing Category
// ============================================================================
const sellerRequestCategorySchema = z.object({
    body: z
        .object({
            categoryId: objectIdSchema.optional(),
            categoryName: z
                .string()
                .trim()
                .min(2, 'Category name must be at least 2 characters long')
                .max(80, 'Category name cannot exceed 80 characters')
                .optional(),
            subCategories: optionalSubCategoriesArraySchema
        })
        .strict()
        .superRefine((data, ctx) => {
            if (!data.categoryId && !data.categoryName) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['categoryName'],
                    message: 'Either an existing categoryId or a new categoryName is required'
                });
            }
            if (data.categoryId && data.categoryName) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['categoryName'],
                    message: 'Provide either categoryId (for existing category) or categoryName (for new category), not both'
                });
            }
            if (data.categoryId && (!data.subCategories || data.subCategories.length === 0)) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['subCategories'],
                    message: 'At least 1 subcategory is required when requesting subcategories inside an existing category'
                });
            }
        })
});

// ============================================================================
// 7. QUERY SCHEMAS (Public Dropdown, SubCategory Lookup & Admin Listing)
// ============================================================================
const getSubCategoriesByCategoryQuerySchema = z.object({
    query: z.object({
        category: z
            .string({ required_error: 'Category query parameter is required' })
            .trim()
            .min(1, 'Category name or slug cannot be empty')
    })
});

const adminListCategoriesQuerySchema = z.object({
    query: z.object({
        page: z.coerce.number().int().min(1).optional().default(1),
        limit: z.coerce.number().int().min(1).max(100).optional().default(20),
        status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
        createdByRole: z.enum(['ADMIN', 'SELLER']).optional(),
        hasPendingSubCategories: z
            .enum(['true', 'false'])
            .transform((val) => val === 'true')
            .optional(),
        search: z.string().trim().toLowerCase().optional()
    })
});

module.exports = {
    adminCreateCategorySchema,
    adminAddSubCategoriesSchema,
    adminUpdateCategorySchema,
    adminReviewCategorySchema,
    adminReviewSubCategorySchema,
    sellerRequestCategorySchema,
    getSubCategoriesByCategoryQuerySchema,
    adminListCategoriesQuerySchema
};