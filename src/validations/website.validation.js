const { z } = require('zod');

// Helper: Domain Sanitizer & Validator (XSS, IP, Port, Protocol & www removal)
const sanitizeAndValidateDomain = (rawDomain) => {
    if (!rawDomain || typeof rawDomain !== 'string') return null;

    const input = rawDomain.trim().toLowerCase();

    // Block XSS / HTML tags
    if (/<[^>]*>/g.test(input)) return null;

    // Block direct IPv4 addresses and port numbers
    if (/^https?:\/\/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(:\d+)?/i.test(input) || /:\d{2,5}/.test(input)) {
        return null;
    }

    // Standard domain format check (Updated {2,24} to support modern TLDs like .technology, .digital)
    const urlPattern = /^(https?:\/\/)?([\da-z\.-]+)\.([a-z\.]{2,24})([\/\w \.-]*)*\/?$/;
    if (!urlPattern.test(input)) return null;

    const cleanDomain = input
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '')
        .split('/')[0]
        .split('?')[0]
        .trim();

    // Reject pure numeric TLD or underscore
    if (/_/.test(cleanDomain) || /^\d+\.\d+\.\d+\.\d+$/.test(cleanDomain)) {
        return null;
    }

    return cleanDomain;
};

// Reusable Helper: Order-preserving case-insensitive deduplication for string arrays
const deduplicatePreserveOrder = (arr) => {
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
};

// Reusable Helper: Convert empty string "" into null, keep undefined untouched on PATCH, and coerce numbers to string
const optionalNullableString = z.preprocess(
    (val) => (typeof val === 'number' ? String(val) : val),
    z
        .string()
        .trim()
        .nullable()
        .optional()
        .transform((val) => {
            if (val === undefined) return undefined;
            if (val === null) return null;
            return val.length > 0 ? val : null;
        })
);

// Reusable Helper: Parse query string booleans ('true' / 'false') safely
const optionalBooleanQuery = z.preprocess((val) => {
    if (val === undefined || val === null || val === '') return undefined;
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') {
        if (val.toLowerCase() === 'true') return true;
        if (val.toLowerCase() === 'false') return false;
    }
    return val;
}, z.boolean().optional());

// Reusable Helper: Parse CSV boolean values ('true'/'yes'/'1' -> true, 'false'/'no'/'0'/'' -> false)
const csvBooleanField = z.preprocess((val) => {
    if (val === undefined || val === null || val === '') return false;
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') {
        const normalized = val.trim().toLowerCase();
        if (['true', 'yes', '1'].includes(normalized)) return true;
        if (['false', 'no', '0'].includes(normalized)) return false;
    }
    return val;
}, z.boolean().default(false));

// Reusable Helper: Parse multipart/form-data string arrays (JSON array string OR '|' / ',' separated string)
const formDataStringArray = (itemSchema, minMessage) =>
    z.preprocess(
        (val) => {
            if (Array.isArray(val)) return val.map((s) => String(s).trim()).filter(Boolean);
            if (typeof val === 'string') {
                const trimmed = val.trim();
                if (!trimmed) return [];
                if (trimmed.startsWith('[')) {
                    try {
                        const parsed = JSON.parse(trimmed);
                        if (Array.isArray(parsed)) {
                            return parsed.map((s) => String(s).trim()).filter(Boolean);
                        }
                    } catch (_) {
                        // Fall back to delimiter split if not valid JSON
                    }
                }
                return trimmed
                    .split(/[|,]/)
                    .map((s) => s.trim())
                    .filter(Boolean);
            }
            return val;
        },
        z.array(itemSchema).min(1, minMessage).transform(deduplicatePreserveOrder)
    );

// Reusable Helper: Parse multipart/form-data optional boolean ('true'/'false' or boolean)
const formDataBoolean = z.preprocess((val) => {
    if (val === undefined || val === null || val === '') return undefined;
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') {
        const normalized = val.trim().toLowerCase();
        if (normalized === 'true' || normalized === '1') return true;
        if (normalized === 'false' || normalized === '0') return false;
    }
    return val;
}, z.boolean().optional());

// Reusable Helper: CSV numeric optional metric scores ("" -> null, "94" -> 94)
const csvOptionalMetricScore = (label) =>
    z.preprocess(
        (val) => (val === '' || val === undefined || val === null ? null : Number(val)),
        z
            .number({ error: `${label} must be a valid number`, invalid_type_error: `${label} must be a valid number` })
            .int(`${label} must be an integer`)
            .min(0, `${label} must be between 0 and 100`)
            .max(100, `${label} must be between 0 and 100`)
            .nullable()
    );

// Reusable Domain Zod Schema with Transform
const domainFieldSchema = z
    .string({ error: 'Domain is required', required_error: 'Domain is required' })
    .trim()
    .min(3, 'Domain must be at least 3 characters long')
    .refine((val) => sanitizeAndValidateDomain(val) !== null, {
        message: 'Invalid domain format, IP address, or malicious characters detected'
    })
    .transform((val) => sanitizeAndValidateDomain(val));

// Reusable Helper: Single Category (Required) + Multiple SubCategories (Optional) Group Item
const categoryGroupItemSchema = z.object({
    category: z
        .string({
            error: 'Category is required',
            required_error: 'Category is required'
        })
        .trim()
        .min(2, 'Category must be at least 2 characters long')
        .max(80, 'Category cannot exceed 80 characters'),
    subCategories: z
        .array(
            z
                .string()
                .trim()
                .min(2, 'Subcategory must be at least 2 characters long')
                .max(80, 'Subcategory cannot exceed 80 characters'),
            {
                error: 'Subcategories must be a list of strings'
            }
        )
        .optional()
        .default([])
        .transform(deduplicatePreserveOrder)
});

// Reusable Helper: Multiple Categories with Optional Multiple SubCategories (Supports JSON & multipart/form-data JSON string)
const categoriesWithSubsSchema = z.preprocess(
    (val) => {
        if (typeof val === 'string') {
            const trimmed = val.trim();
            if (trimmed.startsWith('[')) {
                try {
                    return JSON.parse(trimmed);
                } catch (_) {
                    return val;
                }
            }
        }
        return val;
    },
    z
        .array(categoryGroupItemSchema, {
            error: 'Categories must be an array of { category, subCategories } objects',
            required_error: 'At least 1 category is required'
        })
        .min(1, 'Please select or enter at least 1 category')
        .superRefine((items, ctx) => {
            const seen = new Set();
            items.forEach((item, idx) => {
                const key = item.category.toLowerCase();
                if (seen.has(key)) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        path: [idx, 'category'],
                        message: `Duplicate category '${item.category}' is not allowed. Combine its subcategories instead.`
                    });
                }
                seen.add(key);
            });
        })
);

// 1. Add Single Website Schema (Multiple Categories + Optional SubCategories + Multiple Countries & Languages)
const addWebsiteSchema = z.object({
    body: z
        .object({
            domain: domainFieldSchema,
            isCustomCategory: z.boolean().optional().default(false),
            categories: categoriesWithSubsSchema,
            countries: z
                .array(
                    z
                        .string()
                        .trim()
                        .min(2, 'Country name must be at least 2 characters long')
                        .max(80, 'Country name cannot exceed 80 characters'),
                    {
                        error: 'Countries must be a list of strings',
                        required_error: 'At least 1 country is required'
                    }
                )
                .min(1, 'Please select at least 1 country')
                .transform(deduplicatePreserveOrder),
            languages: z
                .array(
                    z
                        .string()
                        .trim()
                        .min(2, 'Language name must be at least 2 characters long')
                        .max(60, 'Language name cannot exceed 60 characters'),
                    {
                        error: 'Languages must be a list of strings',
                        required_error: 'At least 1 language is required'
                    }
                )
                .min(1, 'Please select at least 1 language')
                .transform(deduplicatePreserveOrder),

            // Commercial Details & Pitch
            price: z.coerce
                .number({
                    error: 'Price must be a valid number',
                    required_error: 'Price is required',
                    invalid_type_error: 'Price must be a valid number'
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
                .int()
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
            allowCasinoBetting: z.boolean().optional().default(false),

            // SEO Authority Scores (DR | DA | AS)
            mozDA: z
                .number({ error: 'Moz DA must be a number' })
                .int('Moz DA must be an integer')
                .min(0, 'Moz DA cannot be less than 0')
                .max(100, 'Moz DA cannot exceed 100')
                .optional()
                .nullable()
                .default(null),
            ahrefsDR: z
                .number({ error: 'Ahrefs DR must be a number' })
                .int('Ahrefs DR must be an integer')
                .min(0, 'Ahrefs DR cannot be less than 0')
                .max(100, 'Ahrefs DR cannot exceed 100')
                .optional()
                .nullable()
                .default(null),
            semrushAS: z
                .number({ error: 'Semrush AS must be a number' })
                .int('Semrush AS must be an integer')
                .min(0, 'Semrush AS cannot be less than 0')
                .max(100, 'Semrush AS cannot exceed 100')
                .optional()
                .nullable()
                .default(null),

            // Traffic, Backlinks, Domain Age & Deals (Marketplace Table UI Fields)
            monthlyTraffic: optionalNullableString.default(null),
            semrushTraffic: optionalNullableString.default(null),
            ahrefsTraffic: optionalNullableString.default(null),
            followedBacklinks: optionalNullableString.default(null),
            noFollowedBacklinks: optionalNullableString.default(null),
            domainAge: optionalNullableString.default(null),
            totalDeals: z.coerce
                .number()
                .int()
                .min(0, 'Total deals cannot be negative')
                .optional()
                .default(0)
        })
        .strict()
});

// 2. Check Domain Pre-Check Query Schema
const checkDomainQuerySchema = z.object({
    query: z.object({
        domain: domainFieldSchema
    })
});

// 3. List Seller & Public Marketplace Websites Query Schema
const listWebsitesQuerySchema = z.object({
    query: z.object({
        page: z.coerce.number().int().min(1).optional().default(1),
        limit: z.coerce.number().int().min(1).max(100).optional().default(10),
        status: z.enum(['PENDING_VERIFICATION', 'ACTIVE', 'REJECTED', 'SUSPENDED']).optional(),
        category: z.string().trim().optional(),
        subCategory: z.string().trim().optional(),
        country: z.string().trim().optional(),
        language: z.string().trim().optional(),
        isInhouse: optionalBooleanQuery,
        showOnLandingPage: optionalBooleanQuery,
        allowAdult: optionalBooleanQuery,
        allowGambling: optionalBooleanQuery,
        allowCasinoBetting: optionalBooleanQuery,
        search: z.string().trim().toLowerCase().optional()
    })
});

// 4. Website ID Param Schema
const websiteIdParamSchema = z.object({
    params: z.object({
        websiteId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid Website ID format')
    })
});

// 5. Bulk CSV Row Validation Schema (Supports "Technology:SaaS,AI|Digital Marketing:SEO" AND "Technology|Digital Marketing")
const csvWebsiteRowSchema = z.object({
    domain: domainFieldSchema,
    countries: z.preprocess(
        (val) => {
            if (Array.isArray(val)) return val.map((s) => String(s).trim()).filter(Boolean);
            if (typeof val === 'string' && val.trim().length > 0) {
                return val
                    .split(/[|,]/)
                    .map((s) => s.trim())
                    .filter(Boolean);
            }
            return [];
        },
        z
            .array(z.string().trim().min(2))
            .min(1, 'At least 1 country is required in CSV (e.g. United States|United Kingdom)')
            .transform(deduplicatePreserveOrder)
    ),
    categories: z.preprocess((val) => {
        if (Array.isArray(val)) return val;
        if (typeof val === 'string' && val.trim().length > 0) {
            const trimmed = val.trim();
            if (trimmed.startsWith('[')) {
                try {
                    return JSON.parse(trimmed);
                } catch (_) {
                    return [];
                }
            }
            // Format: "Technology:SaaS,AI|Digital Marketing:SEO" or "Technology|Digital Marketing"
            return trimmed
                .split('|')
                .map((groupStr) => groupStr.trim())
                .filter(Boolean)
                .map((groupStr) => {
                    const [rawCat, rawSubs = ''] = groupStr.split(':');
                    const subCategories = rawSubs
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean);
                    return {
                        category: (rawCat || '').trim(),
                        subCategories
                    };
                });
        }
        return [];
    }, categoriesWithSubsSchema),
    price: z.coerce
        .number({ error: 'Price must be a valid number', invalid_type_error: 'Price must be a valid number' })
        .min(5, 'Price must be between $5 and $20,000')
        .max(20000, 'Price must be between $5 and $20,000'),
    contentWritingPrice: z.preprocess(
        (val) => (val === '' || val === undefined || val === null ? 0 : Number(val)),
        z.number().nonnegative('Content writing price cannot be negative').default(0)
    ),
    linkInsertionPrice: z.preprocess(
        (val) => (val === '' || val === undefined || val === null ? null : Number(val)),
        z.number().nonnegative('Link insertion price cannot be negative').nullable().default(null)
    ),
    turnaroundDays: z.preprocess(
        (val) => (val === '' || val === undefined || val === null ? 3 : Number(val)),
        z
            .number({ error: 'Turnaround days must be a number', invalid_type_error: 'Turnaround days must be a number' })
            .int('Turnaround days must be an integer')
            .min(1, 'Turnaround days must be between 1 and 30 days')
            .max(30, 'Turnaround days must be between 1 and 30 days')
    ),
    maxLinksAllowed: z.preprocess(
        (val) => (val === '' || val === undefined || val === null ? 2 : Number(val)),
        z.number().int().min(1).max(5).default(2)
    ),
    linkType: z.preprocess(
        (val) => (val === '' || val === undefined || val === null ? 'DoFollow' : String(val).trim()),
        z.enum(['DoFollow', 'NoFollow']).default('DoFollow')
    ),
    languages: z.preprocess(
        (val) => {
            if (Array.isArray(val)) return val.map((s) => String(s).trim()).filter(Boolean);
            if (typeof val === 'string' && val.trim().length > 0) {
                return val
                    .split(/[|,]/)
                    .map((s) => s.trim())
                    .filter(Boolean);
            }
            return ['English'];
        },
        z
            .array(z.string().trim().min(2))
            .min(1, 'At least 1 language is required in CSV (e.g. English|Spanish)')
            .transform(deduplicatePreserveOrder)
    ),

    // Metrics
    mozDA: csvOptionalMetricScore('Moz DA'),
    ahrefsDR: csvOptionalMetricScore('Ahrefs DR'),
    semrushAS: csvOptionalMetricScore('Semrush AS'),

    // Traffic, Backlinks & Domain Info
    monthlyTraffic: optionalNullableString.default(null),
    semrushTraffic: optionalNullableString.default(null),
    ahrefsTraffic: optionalNullableString.default(null),
    followedBacklinks: optionalNullableString.default(null),
    noFollowedBacklinks: optionalNullableString.default(null),
    domainAge: optionalNullableString.default(null),
    totalDeals: z.preprocess(
        (val) => (val === '' || val === undefined || val === null ? 0 : Number(val)),
        z.number().int().min(0).default(0)
    ),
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

    // Restricted Niche Acceptance Flags
    allowAdult: csvBooleanField,
    allowGambling: csvBooleanField,
    allowCasinoBetting: csvBooleanField
});

// ============================================================================
// ADMIN & CATEGORY DROPDOWN VALIDATION SCHEMAS
// ============================================================================

// 6. Admin List All Websites Query Schema
const adminListWebsitesQuerySchema = z.object({
    query: z.object({
        page: z.coerce.number().int().min(1).optional().default(1),
        limit: z.coerce.number().int().min(1).max(100).optional().default(10),
        status: z.enum(['PENDING_VERIFICATION', 'ACTIVE', 'REJECTED', 'SUSPENDED']).optional(),
        sellerId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid Seller ID format').optional(),
        category: z.string().trim().optional(),
        subCategory: z.string().trim().optional(),
        country: z.string().trim().optional(),
        language: z.string().trim().optional(),
        isInhouse: optionalBooleanQuery,
        showOnLandingPage: optionalBooleanQuery,
        allowAdult: optionalBooleanQuery,
        allowGambling: optionalBooleanQuery,
        allowCasinoBetting: optionalBooleanQuery,
        search: z.string().trim().toLowerCase().optional()
    })
});

// 7. Admin Verify / Update Seller Website Status & SEO Metrics Schema
const adminReviewWebsiteSchema = z.object({
    params: z.object({
        slug: z
            .string({ error: 'Website slug is required', required_error: 'Website slug is required' })
            .trim()
            .toLowerCase()
            .min(3, 'Invalid website slug')
            .max(150, 'Website slug is too long')
            .regex(/^[a-z0-9.-]+$|^[0-9a-fA-F]{24}$/, 'Invalid website slug format')
    }),
    body: z.object({
        status: z.enum(['PENDING_VERIFICATION', 'ACTIVE', 'REJECTED', 'SUSPENDED'], {
            error: 'Status must be ACTIVE, REJECTED, SUSPENDED, or PENDING_VERIFICATION',
            required_error: 'Status is required'
        }),
        adminReviewNotes: optionalNullableString,
        categories: categoriesWithSubsSchema.optional(),
        mozDA: z.coerce.number().int().min(0).max(100).nullable().optional(),
        ahrefsDR: z.coerce.number().int().min(0).max(100).nullable().optional(),
        semrushAS: z.coerce.number().int().min(0).max(100).nullable().optional(),
        monthlyTraffic: optionalNullableString,
        semrushTraffic: optionalNullableString,
        ahrefsTraffic: optionalNullableString,
        followedBacklinks: optionalNullableString,
        noFollowedBacklinks: optionalNullableString,
        domainAge: optionalNullableString,
        totalDeals: z.coerce.number().int().min(0).optional()
    })
});

// 8. Get Subcategories by Main Category Query Schema (Dropdown 2)
const getSubCategoriesQuerySchema = z.object({
    query: z.object({
        category: z
            .string({
                error: 'Category query parameter is required',
                required_error: 'Category query parameter is required'
            })
            .trim()
            .min(1, 'Category query parameter is required')
    })
});

// 9. Seller: Update Website Schema (All Editable Commercial, Category, Country, Language & SEO Metrics Fields)
const updateWebsiteSchema = z.object({
    params: z.object({
        slug: z
            .string({ error: 'Website slug is required', required_error: 'Website slug is required' })
            .trim()
            .toLowerCase()
            .min(3, 'Invalid website slug')
            .max(150, 'Website slug is too long')
            .regex(/^[a-z0-9.-]+$|^[0-9a-fA-F]{24}$/, 'Invalid website slug format')
    }),
    body: z
        .object({
            isCustomCategory: z.boolean().optional(),
            categories: categoriesWithSubsSchema.optional(),
            countries: z
                .array(
                    z
                        .string()
                        .trim()
                        .min(2, 'Country name must be at least 2 characters long')
                        .max(80, 'Country name cannot exceed 80 characters')
                )
                .min(1, 'Please select at least 1 country')
                .transform(deduplicatePreserveOrder)
                .optional(),
            languages: z
                .array(
                    z
                        .string()
                        .trim()
                        .min(2, 'Language name must be at least 2 characters long')
                        .max(60, 'Language name cannot exceed 60 characters')
                )
                .min(1, 'Please select at least 1 language')
                .transform(deduplicatePreserveOrder)
                .optional(),

            // Commercial Details & Pitch
            price: z.coerce
                .number({
                    error: 'Price must be a valid number',
                    invalid_type_error: 'Price must be a valid number'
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
                .int()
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
            allowCasinoBetting: z.boolean().optional(),

            // SEO Authority Scores (DR | DA | AS)
            mozDA: z.preprocess(
                (val) => (val === '' ? null : val === undefined ? undefined : Number(val)),
                z
                    .number({ error: 'Moz DA must be a number', invalid_type_error: 'Moz DA must be a number' })
                    .int('Moz DA must be an integer')
                    .min(0, 'Moz DA cannot be less than 0')
                    .max(100, 'Moz DA cannot exceed 100')
                    .nullable()
                    .optional()
            ),
            ahrefsDR: z.preprocess(
                (val) => (val === '' ? null : val === undefined ? undefined : Number(val)),
                z
                    .number({ error: 'Ahrefs DR must be a number', invalid_type_error: 'Ahrefs DR must be a number' })
                    .int('Ahrefs DR must be an integer')
                    .min(0, 'Ahrefs DR cannot be less than 0')
                    .max(100, 'Ahrefs DR cannot exceed 100')
                    .nullable()
                    .optional()
            ),
            semrushAS: z.preprocess(
                (val) => (val === '' ? null : val === undefined ? undefined : Number(val)),
                z
                    .number({ error: 'Semrush AS must be a number', invalid_type_error: 'Semrush AS must be a number' })
                    .int('Semrush AS must be an integer')
                    .min(0, 'Semrush AS cannot be less than 0')
                    .max(100, 'Semrush AS cannot exceed 100')
                    .nullable()
                    .optional()
            ),

            // Traffic, Backlinks, Domain Age & Deals
            monthlyTraffic: optionalNullableString,
            semrushTraffic: optionalNullableString,
            ahrefsTraffic: optionalNullableString,
            followedBacklinks: optionalNullableString,
            noFollowedBacklinks: optionalNullableString,
            domainAge: optionalNullableString,
            totalDeals: z.coerce
                .number()
                .int()
                .min(0, 'Total deals cannot be negative')
                .optional()
        })
        .strict()
        .refine((data) => Object.keys(data).length > 0, {
            message: 'At least one field is required to update'
        })
});

const websiteSlugParamSchema = z.object({
    params: z.object({
        slug: z
            .string({ error: 'Website slug is required', required_error: 'Website slug is required' })
            .trim()
            .toLowerCase()
            .min(3, 'Invalid website slug')
            .max(150, 'Website slug is too long')
            .regex(/^[a-z0-9.-]+$|^[0-9a-fA-F]{24}$/, 'Invalid website slug format')
    })
});

// ============================================================================
// ADMIN DEDICATED IN-HOUSE WEBSITES & PUBLIC IN-HOUSE SCHEMAS
// ============================================================================

// 10. Admin: Create In-House Website Schema (Supports multipart/form-data with thumbnail upload)
const adminCreateInhouseWebsiteSchema = z.object({
    body: z
        .object({
            domain: domainFieldSchema,
            categories: categoriesWithSubsSchema,
            countries: formDataStringArray(
                z
                    .string()
                    .trim()
                    .min(2, 'Country name must be at least 2 characters long')
                    .max(80, 'Country name cannot exceed 80 characters'),
                'Please select at least 1 country'
            ),
            languages: formDataStringArray(
                z
                    .string()
                    .trim()
                    .min(2, 'Language name must be at least 2 characters long')
                    .max(60, 'Language name cannot exceed 60 characters'),
                'Please select at least 1 language'
            ),

            // Commercial Details & Pitch
            price: z.coerce
                .number({
                    error: 'Price must be a valid number',
                    required_error: 'Price is required',
                    invalid_type_error: 'Price must be a valid number'
                })
                .min(5, 'Price must be at least $5')
                .max(20000, 'Price cannot exceed $20,000'),
            contentWritingPrice: z.preprocess(
                (val) => (val === '' || val === undefined || val === null ? 0 : Number(val)),
                z.number().nonnegative('Content writing price cannot be negative').default(0)
            ),
            linkInsertionPrice: z.preprocess(
                (val) => (val === '' || val === undefined || val === null ? null : Number(val)),
                z.number().nonnegative('Link insertion price cannot be negative').nullable().default(null)
            ),
            turnaroundDays: z.preprocess(
                (val) => (val === '' || val === undefined || val === null ? 3 : Number(val)),
                z
                    .number()
                    .int('Turnaround days must be a whole number')
                    .min(1, 'Turnaround days must be at least 1 day')
                    .max(30, 'Turnaround days cannot exceed 30 days')
            ),
            maxLinksAllowed: z.preprocess(
                (val) => (val === '' || val === undefined || val === null ? 2 : Number(val)),
                z.number().int().min(1, 'Minimum 1 link must be allowed').max(5, 'Maximum 5 links are allowed')
            ),
            linkType: z.preprocess(
                (val) => (val === '' || val === undefined || val === null ? 'DoFollow' : String(val).trim()),
                z.enum(['DoFollow', 'NoFollow'])
            ),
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

            // In-House Landing Page Showcase Flag & Optional Thumbnail URL fallback
            showOnLandingPage: formDataBoolean.default(false),
            thumbnail: optionalNullableString.default(null),

            // Restricted Niche Acceptance Flags (Default false = Not Allowed)
            allowAdult: formDataBoolean.default(false),
            allowGambling: formDataBoolean.default(false),
            allowCasinoBetting: formDataBoolean.default(false),

            // SEO Authority Scores (DR | DA | AS)
            mozDA: z.preprocess(
                (val) => (val === '' || val === undefined || val === null ? null : Number(val)),
                z.number().int().min(0).max(100).nullable().default(null)
            ),
            ahrefsDR: z.preprocess(
                (val) => (val === '' || val === undefined || val === null ? null : Number(val)),
                z.number().int().min(0).max(100).nullable().default(null)
            ),
            semrushAS: z.preprocess(
                (val) => (val === '' || val === undefined || val === null ? null : Number(val)),
                z.number().int().min(0).max(100).nullable().default(null)
            ),

            // Traffic, Backlinks, Domain Age & Deals
            monthlyTraffic: optionalNullableString.default(null),
            semrushTraffic: optionalNullableString.default(null),
            ahrefsTraffic: optionalNullableString.default(null),
            followedBacklinks: optionalNullableString.default(null),
            noFollowedBacklinks: optionalNullableString.default(null),
            domainAge: optionalNullableString.default(null),
            totalDeals: z.preprocess(
                (val) => (val === '' || val === undefined || val === null ? 0 : Number(val)),
                z.number().int().min(0).default(0)
            )
        })
        .strict()
});

// 11. Admin: Update In-House Website Schema (Supports multipart/form-data & JSON, updating details, showOnLandingPage, and thumbnail image)
const adminUpdateInhouseWebsiteSchema = z.object({
    params: z.object({
        slug: z
            .string({ error: 'Website slug is required', required_error: 'Website slug is required' })
            .trim()
            .toLowerCase()
            .min(3, 'Invalid website slug')
            .max(150, 'Website slug is too long')
            .regex(/^[a-z0-9.-]+$|^[0-9a-fA-F]{24}$/, 'Invalid website slug format')
    }),
    body: z
        .object({
            status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
            categories: categoriesWithSubsSchema.optional(),
            countries: formDataStringArray(
                z
                    .string()
                    .trim()
                    .min(2, 'Country name must be at least 2 characters long')
                    .max(80, 'Country name cannot exceed 80 characters'),
                'Please select at least 1 country'
            ).optional(),
            languages: formDataStringArray(
                z
                    .string()
                    .trim()
                    .min(2, 'Language name must be at least 2 characters long')
                    .max(60, 'Language name cannot exceed 60 characters'),
                'Please select at least 1 language'
            ).optional(),

            // Commercial Details & Pitch
            price: z.preprocess(
                (val) => (val === '' || val === undefined ? undefined : Number(val)),
                z
                    .number({ error: 'Price must be a valid number', invalid_type_error: 'Price must be a valid number' })
                    .min(5, 'Price must be at least $5')
                    .max(20000, 'Price cannot exceed $20,000')
                    .optional()
            ),
            contentWritingPrice: z.preprocess(
                (val) => (val === '' || val === undefined ? undefined : Number(val)),
                z
                    .number({ error: 'Content writing price must be a number', invalid_type_error: 'Content writing price must be a number' })
                    .nonnegative('Content writing price cannot be negative')
                    .optional()
            ),
            linkInsertionPrice: z.preprocess(
                (val) => (val === '' || val === null ? null : val === undefined ? undefined : Number(val)),
                z
                    .number({ error: 'Link insertion price must be a number', invalid_type_error: 'Link insertion price must be a number' })
                    .nonnegative('Link insertion price cannot be negative')
                    .nullable()
                    .optional()
            ),
            turnaroundDays: z.preprocess(
                (val) => (val === '' || val === undefined ? undefined : Number(val)),
                z
                    .number({ error: 'Turnaround days must be a number', invalid_type_error: 'Turnaround days must be a number' })
                    .int('Turnaround days must be a whole number')
                    .min(1, 'Turnaround days must be at least 1 day')
                    .max(30, 'Turnaround days cannot exceed 30 days')
                    .optional()
            ),
            maxLinksAllowed: z.preprocess(
                (val) => (val === '' || val === undefined ? undefined : Number(val)),
                z
                    .number()
                    .int()
                    .min(1, 'Minimum 1 link must be allowed')
                    .max(5, 'Maximum 5 links are allowed')
                    .optional()
            ),
            linkType: z.preprocess(
                (val) => (val === '' || val === undefined ? undefined : String(val).trim()),
                z.enum(['DoFollow', 'NoFollow']).optional()
            ),
            samplePostUrl: z
                .string()
                .trim()
                .url('Sample post URL must be a valid URL')
                .optional()
                .nullable()
                .or(z.literal(''))
                .transform((val) => {
                    if (val === undefined) return undefined;
                    return val === '' ? null : val;
                }),
            description: z
                .string()
                .trim()
                .max(1000, 'Description cannot exceed 1000 characters')
                .optional()
                .nullable()
                .or(z.literal(''))
                .transform((val) => {
                    if (val === undefined) return undefined;
                    return val === '' ? null : val;
                }),

            // In-House Landing Page Toggle & Optional Thumbnail URL
            showOnLandingPage: formDataBoolean,
            thumbnail: optionalNullableString,

            // Restricted Niche Acceptance Flags
            allowAdult: formDataBoolean,
            allowGambling: formDataBoolean,
            allowCasinoBetting: formDataBoolean,

            // SEO Authority Scores & Traffic Metrics
            mozDA: z.preprocess(
                (val) => (val === '' || val === null ? null : val === undefined ? undefined : Number(val)),
                z
                    .number({ error: 'Moz DA must be a number', invalid_type_error: 'Moz DA must be a number' })
                    .int('Moz DA must be an integer')
                    .min(0)
                    .max(100)
                    .nullable()
                    .optional()
            ),
            ahrefsDR: z.preprocess(
                (val) => (val === '' || val === null ? null : val === undefined ? undefined : Number(val)),
                z
                    .number({ error: 'Ahrefs DR must be a number', invalid_type_error: 'Ahrefs DR must be a number' })
                    .int('Ahrefs DR must be an integer')
                    .min(0)
                    .max(100)
                    .nullable()
                    .optional()
            ),
            semrushAS: z.preprocess(
                (val) => (val === '' || val === null ? null : val === undefined ? undefined : Number(val)),
                z
                    .number({ error: 'Semrush AS must be a number', invalid_type_error: 'Semrush AS must be a number' })
                    .int('Semrush AS must be an integer')
                    .min(0)
                    .max(100)
                    .nullable()
                    .optional()
            ),
            monthlyTraffic: optionalNullableString,
            semrushTraffic: optionalNullableString,
            ahrefsTraffic: optionalNullableString,
            followedBacklinks: optionalNullableString,
            noFollowedBacklinks: optionalNullableString,
            domainAge: optionalNullableString,
            totalDeals: z.preprocess(
                (val) => (val === '' || val === undefined ? undefined : Number(val)),
                z.number().int().min(0).optional()
            )
        })
        .strict()
});

// 12. Public In-House Websites Query Schema (Supports ?showOnLandingPage=true filter)
const publicInhouseQuerySchema = z.object({
    query: z.object({
        page: z.coerce.number().int().min(1).optional().default(1),
        limit: z.coerce.number().int().min(1).max(100).optional().default(10),
        category: z.string().trim().optional(),
        subCategory: z.string().trim().optional(),
        country: z.string().trim().optional(),
        language: z.string().trim().optional(),
        showOnLandingPage: optionalBooleanQuery,
        allowAdult: optionalBooleanQuery,
        allowGambling: optionalBooleanQuery,
        allowCasinoBetting: optionalBooleanQuery,
        search: z.string().trim().toLowerCase().optional()
    })
});

// ============================================================================
// PUBLIC PAGINATED TOP SELLERS, SELLER PLACEMENT REQUEST & ADMIN RANKING SCHEMAS
// ============================================================================

const objectIdRegex = /^[0-9a-fA-F]{24}$/;

// 13. Public Website Details Query Schema (Pagination for Left-Side "Top Sellers" List)
const publicWebsiteDetailsQuerySchema = z.object({
    params: z.object({
        slug: z
            .string({ error: 'Website slug is required', required_error: 'Website slug is required' })
            .trim()
            .toLowerCase()
            .min(3, 'Invalid website slug')
            .max(150, 'Website slug is too long')
            .regex(/^[a-z0-9.-]+$|^[0-9a-fA-F]{24}$/, 'Invalid website slug format')
    }),
    query: z.object({
        page: z.coerce.number().int().min(1).optional().default(1),
        limit: z.coerce.number().int().min(1).max(50).optional().default(10)
    })
});

// 14. Seller: Request Sponsored or Top Sellers Placement
const sellerPlacementRequestSchema = z.object({
    params: z.object({
        slug: z
            .string({ error: 'Website slug is required', required_error: 'Website slug is required' })
            .trim()
            .toLowerCase()
            .min(3, 'Invalid website slug')
            .max(150, 'Website slug is too long')
            .regex(/^[a-z0-9.-]+$|^[0-9a-fA-F]{24}$/, 'Invalid website slug format')
    }),
    body: z.object({
        requestType: z.enum(['SPONSORED', 'TOP_SELLERS'], {
            error: 'Request type must be either SPONSORED or TOP_SELLERS',
            required_error: 'Request type is required'
        }),
        sellerNote: optionalNullableString
    })
});

// 15. Admin: List Placement Requests Query Schema
const adminPlacementRequestsQuerySchema = z.object({
    query: z.object({
        page: z.coerce.number().int().min(1).optional().default(1),
        limit: z.coerce.number().int().min(1).max(100).optional().default(10),
        status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
        requestType: z.enum(['SPONSORED', 'TOP_SELLERS']).optional(),
        search: z.string().trim().toLowerCase().optional()
    })
});

// 16. Admin: Approve / Reject Seller Placement Request
const adminReviewPlacementRequestSchema = z.object({
    params: z.object({
        offerId: z.string().regex(objectIdRegex, 'Invalid Offer ID format')
    }),
    body: z.object({
        action: z.enum(['APPROVE', 'REJECT'], {
            error: 'Action must be APPROVE or REJECT',
            required_error: 'Action is required'
        }),
        slotOrOrder: z.coerce.number().int().min(1).optional(),
        adminNote: optionalNullableString
    })
});

// 17. Admin: Bulk Update Website Offers Ranking (Sponsored Max 3 + Top Sellers displayOrder + Visibility)
const adminUpdateWebsiteOffersRankingSchema = z.object({
    params: z.object({
        slug: z
            .string({ error: 'Website slug is required', required_error: 'Website slug is required' })
            .trim()
            .toLowerCase()
            .min(3, 'Invalid website slug')
            .max(150, 'Website slug is too long')
            .regex(/^[a-z0-9.-]+$|^[0-9a-fA-F]{24}$/, 'Invalid website slug format')
    }),
    body: z.object({
        offers: z
            .array(
                z.object({
                    offerId: z.string().regex(objectIdRegex, 'Invalid Offer ID format'),
                    isSponsored: z.boolean().optional(),
                    sponsoredOrder: z.coerce.number().int().min(1).max(3).nullable().optional(),
                    displayOrder: z.coerce.number().int().min(1).nullable().optional(),
                    isOfferVisible: z.boolean().optional(),
                    status: z.enum(['PENDING_VERIFICATION', 'ACTIVE', 'REJECTED', 'SUSPENDED']).optional(),
                    price: z.coerce.number().min(5).max(20000).optional(),
                    contentWritingPrice: z.coerce.number().nonnegative().optional(),
                    linkInsertionPrice: z.coerce.number().nonnegative().nullable().optional(),
                    turnaroundDays: z.coerce.number().int().min(1).max(30).optional(),
                    adminReviewNotes: optionalNullableString
                })
            )
            .min(1, 'At least 1 offer update is required')
    })
});

module.exports = {
    addWebsiteSchema,
    checkDomainQuerySchema,
    listWebsitesQuerySchema,
    websiteIdParamSchema,
    csvWebsiteRowSchema,
    adminListWebsitesQuerySchema,
    adminReviewWebsiteSchema,
    getSubCategoriesQuerySchema,
    updateWebsiteSchema,
    websiteSlugParamSchema,
    adminCreateInhouseWebsiteSchema,
    adminUpdateInhouseWebsiteSchema,
    publicInhouseQuerySchema,
    publicWebsiteDetailsQuerySchema,
    sellerPlacementRequestSchema,
    adminPlacementRequestsQuerySchema,
    adminReviewPlacementRequestSchema,
    adminUpdateWebsiteOffersRankingSchema
};