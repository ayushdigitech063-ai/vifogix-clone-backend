const { z } = require('zod');
const {
    PORTFOLIO_CATEGORIES,
    DEFAULT_PORTFOLIO_CATEGORY,
    VALID_PORTFOLIO_CATEGORIES
} = require('../constants/portfolioCategories');

const optionalMetricScore = z.preprocess(
    (val) => (val === '' || val === undefined || val === null ? null : Number(val)),
    z
        .number({ error: 'Score must be a valid number', invalid_type_error: 'Score must be a valid number' })
        .int('Score must be an integer')
        .min(0, 'Score cannot be less than 0')
        .max(100, 'Score cannot exceed 100')
        .nullable()
        .optional()
);

const optionalThumbnailUrlSchema = z.preprocess(
    (val) =>
        typeof val === 'string' && val.trim() === ''
            ? undefined
            : typeof val === 'string'
            ? val.trim()
            : val,
    z
        .string()
        .url('Thumbnail must be a valid http/https image URL')
        .refine((url) => /^https?:\/\//i.test(url), {
            message: 'Thumbnail URL must start with http:// or https://'
        })
        .optional()
);

const inhouseSchema = z.object({
    DA: optionalMetricScore,
    PA: optionalMetricScore,
    SS: optionalMetricScore
});

const parseJsonField = (schema, fieldName) =>
    z.preprocess(
        (val) => {
            if (typeof val === 'string') {
                if (val.trim() === '') return undefined;
                try {
                    return JSON.parse(val);
                } catch {
                    return '__INVALID_JSON__';
                }
            }
            return val;
        },
        schema.refine((val) => val !== '__INVALID_JSON__', {
            message: `Invalid JSON format for ${fieldName}`
        })
    );

const parseBooleanField = z.preprocess((val) => {
    if (val === 'true' || val === true) return true;
    if (val === 'false' || val === false) return false;
    return val;
}, z.boolean());

const identifierRegex = /^(?:[0-9a-fA-F]{24}|[a-z0-9]+(?:-[a-z0-9]+)*)$/;

const portfolioIdentifierParamSchema = z.object({
    params: z.object({
        identifier: z
            .string({ required_error: 'Project slug or ID is required' })
            .trim()
            .toLowerCase()
            .min(2, 'Invalid project identifier')
            .max(150, 'Identifier is too long')
            .regex(identifierRegex, 'Invalid project slug or ID format')
    })
});

const portfolioSlugParamSchema = z.object({
    params: z.object({
        slug: z
            .string({ required_error: 'Project slug is required' })
            .trim()
            .toLowerCase()
            .min(2, 'Invalid project slug')
            .max(150, 'Project slug is too long')
            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid project slug format')
    })
});

const createPortfolioSchema = z.object({
    body: z
        .object({
            title: z
                .string({ error: 'Title is required', required_error: 'Title is required' })
                .trim()
                .min(2, 'Title must be at least 2 characters long'),
            domainUrl: z
                .string({ error: 'Domain URL is required', required_error: 'Domain URL is required' })
                .trim()
                .min(3, 'Domain URL is required'),
            category: z.preprocess(
                (val) =>
                    typeof val === 'string' && val.trim() === ''
                        ? DEFAULT_PORTFOLIO_CATEGORY
                        : typeof val === 'string'
                        ? val.trim()
                        : val,
                z
                    .enum(VALID_PORTFOLIO_CATEGORIES, {
                        errorMap: () => ({
                            message: `Invalid category. Allowed categories: ${VALID_PORTFOLIO_CATEGORIES.join(', ')}`
                        })
                    })
                    .default(DEFAULT_PORTFOLIO_CATEGORY)
            ),
            subCategory: z.preprocess(
                (val) =>
                    val === undefined || val === null || (typeof val === 'string' && val.trim() === '')
                        ? null
                        : typeof val === 'string'
                        ? val.trim()
                        : val,
                z.string().nullable().optional()
            ),
            thumbnail: optionalThumbnailUrlSchema,
            description: z
                .string({ error: 'Description is required', required_error: 'Description is required' })
                .trim()
                .min(10, 'Description must be at least 10 characters long'),
            inhouse: parseJsonField(inhouseSchema.optional(), 'inhouse').optional(),
            isVerified: parseBooleanField.optional().default(true),
            order: z.coerce.number().int().optional().default(0),
            isActive: parseBooleanField.optional().default(true)
        })
        .superRefine((data, ctx) => {
            if (data.subCategory) {
                const allowedSubs = PORTFOLIO_CATEGORIES[data.category] || [];
                if (!allowedSubs.includes(data.subCategory)) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        path: ['subCategory'],
                        message: `Invalid subCategory '${data.subCategory}' for '${data.category}'. Allowed: ${allowedSubs.join(', ')}`
                    });
                }
            }
        })
});

const updatePortfolioSchema = z.object({
    params: z.object({
        identifier: z
            .string({ required_error: 'Project slug or ID is required' })
            .trim()
            .toLowerCase()
            .regex(identifierRegex, 'Invalid project slug or ID format')
    }),
    body: z
        .object({
            title: z.string().trim().min(2, 'Title must be at least 2 characters long').optional(),
            domainUrl: z.string().trim().min(3, 'Domain URL is required').optional(),
            category: z.preprocess(
                (val) =>
                    typeof val === 'string' && val.trim() === ''
                        ? DEFAULT_PORTFOLIO_CATEGORY
                        : typeof val === 'string'
                        ? val.trim()
                        : val,
                z
                    .enum(VALID_PORTFOLIO_CATEGORIES, {
                        errorMap: () => ({
                            message: `Invalid category. Allowed categories: ${VALID_PORTFOLIO_CATEGORIES.join(', ')}`
                        })
                    })
                    .optional()
            ),
            subCategory: z.preprocess(
                (val) => {
                    if (val === undefined) return undefined;
                    if (val === null || (typeof val === 'string' && val.trim() === '')) return null;
                    return typeof val === 'string' ? val.trim() : val;
                },
                z.string().nullable().optional()
            ),
            thumbnail: optionalThumbnailUrlSchema,
            description: z.string().trim().min(10, 'Description must be at least 10 characters long').optional(),
            inhouse: parseJsonField(inhouseSchema.optional(), 'inhouse').optional(),
            isVerified: parseBooleanField.optional(),
            order: z.coerce.number().int().optional(),
            isActive: parseBooleanField.optional()
        })
        .superRefine((data, ctx) => {
            if (data.subCategory) {
                const targetCategory = data.category || DEFAULT_PORTFOLIO_CATEGORY;
                const allowedSubs = PORTFOLIO_CATEGORIES[targetCategory] || [];
                if (!allowedSubs.includes(data.subCategory)) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        path: ['subCategory'],
                        message: `Invalid subCategory '${data.subCategory}' for '${targetCategory}'. Allowed: ${allowedSubs.join(', ')}`
                    });
                }
            }
        })
});

const togglePortfolioStatusSchema = z.object({
    params: z.object({
        identifier: z
            .string({ required_error: 'Project slug or ID is required' })
            .trim()
            .toLowerCase()
            .regex(identifierRegex, 'Invalid project slug or ID format')
    }),
    body: z.object({
        isActive: parseBooleanField
    })
});

module.exports = {
    createPortfolioSchema,
    updatePortfolioSchema,
    portfolioIdentifierParamSchema,
    portfolioSlugParamSchema,
    togglePortfolioStatusSchema
};