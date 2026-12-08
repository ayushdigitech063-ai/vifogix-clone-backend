const { z } = require('zod');

const optionalNullableString = z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null));

const websiteSlugParam = z
    .string({
        error: 'Website slug is required',
        required_error: 'Website slug is required'
    })
    .trim()
    .toLowerCase()
    .min(3, 'Invalid website slug')
    .max(150, 'Website slug is too long')
    .regex(/^[a-z0-9.-]+$|^[0-9a-fA-F]{24}$/, 'Invalid website slug format');

const listingIdParam = z
    .string({
        error: 'Listing ID is required',
        required_error: 'Listing ID is required'
    })
    .regex(/^[0-9a-fA-F]{24}$/, 'Invalid Listing ID format');

// 1. Seller: Submit a competing listing on an already-registered domain
const createWebsiteListingSchema = z.object({
    params: z.object({
        slug: websiteSlugParam
    }),
    body: z
        .object({
            price: z.coerce
                .number({
                    error: 'Guest post publishing price must be a valid number',
                    required_error: 'Guest post publishing price is required',
                    invalid_type_error: 'Guest post publishing price must be a valid number'
                })
                .min(5, 'Price must be at least $5')
                .max(20000, 'Price cannot exceed $20,000'),
            contentWritingPrice: z.coerce
                .number({
                    error: 'Content writing price must be a number',
                    invalid_type_error: 'Content writing price must be a number'
                })
                .nonnegative('Content writing price cannot be negative')
                .optional()
                .default(0),
            linkInsertionPrice: z
                .union([z.null(), z.literal(''), z.coerce.number().nonnegative('Link insertion price cannot be negative')])
                .optional()
                .transform((val) => (val === '' || val === undefined ? null : val)),
            turnaroundDays: z.coerce
                .number({
                    error: 'Turnaround days must be a number',
                    invalid_type_error: 'Turnaround days must be a number'
                })
                .int('Turnaround days must be a whole number')
                .min(1, 'Turnaround days must be at least 1 day')
                .max(30, 'Turnaround days cannot exceed 30 days')
                .optional()
                .default(3),
            maxLinksAllowed: z.coerce
                .number()
                .int('Max links allowed must be an integer')
                .min(1, 'Minimum 1 link must be allowed')
                .max(5, 'Maximum 5 links are allowed')
                .optional()
                .default(2),
            linkType: z
                .enum(['DoFollow', 'NoFollow'], {
                    error: 'Link type must be either DoFollow or NoFollow',
                    errorMap: () => ({ message: 'Link type must be either DoFollow or NoFollow' })
                })
                .optional()
                .default('DoFollow'),
            samplePostUrl: z
                .string()
                .trim()
                .url('Sample post URL must be a valid URL')
                .optional()
                .nullable()
                .or(z.literal(''))
                .transform((val) => (val === '' ? null : val ?? null)),
            description: z
                .string()
                .trim()
                .max(1000, 'Description cannot exceed 1000 characters')
                .optional()
                .nullable()
                .or(z.literal(''))
                .transform((val) => (val && val.length > 0 ? val : null)),

            // Restricted Niche Acceptance Flags (Default false = Not Allowed)
            allowAdult: z.boolean().optional().default(false),
            allowGambling: z.boolean().optional().default(false),
            allowCasinoBetting: z.boolean().optional().default(false)
        })
        .strict()
});

// 2. Seller: Update their existing competing listing
const updateWebsiteListingSchema = z.object({
    params: z.object({
        listingId: listingIdParam
    }),
    body: z
        .object({
            price: z.coerce
                .number({
                    error: 'Guest post publishing price must be a valid number',
                    invalid_type_error: 'Guest post publishing price must be a valid number'
                })
                .min(5, 'Price must be at least $5')
                .max(20000, 'Price cannot exceed $20,000')
                .optional(),
            contentWritingPrice: z.coerce
                .number({
                    error: 'Content writing price must be a number',
                    invalid_type_error: 'Content writing price must be a number'
                })
                .nonnegative('Content writing price cannot be negative')
                .optional(),
            linkInsertionPrice: z
                .union([z.null(), z.literal(''), z.coerce.number().nonnegative('Link insertion price cannot be negative')])
                .optional()
                .transform((val) => (val === '' ? null : val)),
            turnaroundDays: z.coerce
                .number({
                    error: 'Turnaround days must be a number',
                    invalid_type_error: 'Turnaround days must be a number'
                })
                .int('Turnaround days must be a whole number')
                .min(1, 'Turnaround days must be at least 1 day')
                .max(30, 'Turnaround days cannot exceed 30 days')
                .optional(),
            maxLinksAllowed: z.coerce
                .number()
                .int('Max links allowed must be an integer')
                .min(1, 'Minimum 1 link must be allowed')
                .max(5, 'Maximum 5 links are allowed')
                .optional(),
            linkType: z
                .enum(['DoFollow', 'NoFollow'], {
                    error: 'Link type must be either DoFollow or NoFollow',
                    errorMap: () => ({ message: 'Link type must be either DoFollow or NoFollow' })
                })
                .optional(),
            samplePostUrl: z
                .string()
                .trim()
                .url('Sample post URL must be a valid URL')
                .optional()
                .nullable()
                .or(z.literal(''))
                .transform((val) => (val === '' ? null : val)),
            description: z
                .string()
                .trim()
                .max(1000, 'Description cannot exceed 1000 characters')
                .optional()
                .nullable()
                .or(z.literal(''))
                .transform((val) => (val === '' ? null : val)),

            // Restricted Niche Acceptance Flags
            allowAdult: z.boolean().optional(),
            allowGambling: z.boolean().optional(),
            allowCasinoBetting: z.boolean().optional()
        })
        .strict()
        .refine((data) => Object.keys(data).length > 0, {
            message: 'At least one field is required to update'
        })
});

// 3. Seller: List own competing listings
const listMyWebsiteListingsQuerySchema = z.object({
    query: z.object({
        page: z.coerce.number().int().min(1).optional().default(1),
        limit: z.coerce.number().int().min(1).max(100).optional().default(10),
        status: z.enum(['PENDING_VERIFICATION', 'ACTIVE', 'REJECTED', 'SUSPENDED']).optional(),
        search: z.string().trim().toLowerCase().optional()
    })
});

// 4. Listing ID Param Schema
const websiteListingIdParamSchema = z.object({
    params: z.object({
        listingId: listingIdParam
    })
});

// 5. Admin: List all competing listings
const adminListWebsiteListingsQuerySchema = z.object({
    query: z.object({
        page: z.coerce.number().int().min(1).optional().default(1),
        limit: z.coerce.number().int().min(1).max(100).optional().default(10),
        status: z.enum(['PENDING_VERIFICATION', 'ACTIVE', 'REJECTED', 'SUSPENDED']).optional(),
        websiteId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid Website ID format').optional(),
        sellerId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid Seller ID format').optional(),
        search: z.string().trim().toLowerCase().optional()
    })
});

// 6. Admin: Approve / Reject / Suspend a competing listing
const adminReviewWebsiteListingSchema = z.object({
    params: z.object({
        listingId: listingIdParam
    }),
    body: z
        .object({
            status: z.enum(['PENDING_VERIFICATION', 'ACTIVE', 'REJECTED', 'SUSPENDED'], {
                error: 'Status must be ACTIVE, REJECTED, SUSPENDED, or PENDING_VERIFICATION',
                required_error: 'Status is required'
            }),
            adminReviewNotes: optionalNullableString
        })
        .strict()
});

module.exports = {
    createWebsiteListingSchema,
    updateWebsiteListingSchema,
    listMyWebsiteListingsQuerySchema,
    websiteListingIdParamSchema,
    adminListWebsiteListingsQuerySchema,
    adminReviewWebsiteListingSchema
};