const { z } = require('zod');

const objectIdSchema = z
    .string({ required_error: 'ID is required', invalid_type_error: 'ID must be a string' })
    .trim()
    .regex(/^[0-9a-fA-F]{24}$/, 'Invalid MongoDB ObjectId format');

const adminCreateCountrySchema = z.object({
    body: z
        .object({
            name: z
                .string({ required_error: 'Country name is required' })
                .trim()
                .min(2, 'Country name must be at least 2 characters long')
                .max(80, 'Country name cannot exceed 80 characters'),
            code: z
                .string()
                .trim()
                .min(2, 'Country code must be at least 2 characters')
                .max(5, 'Country code cannot exceed 5 characters')
                .optional()
                .nullable()
                .or(z.literal(''))
                .transform((val) => (val && val.length > 0 ? val.toUpperCase() : null)),
            isActive: z.boolean().optional().default(true)
        })
        .strict()
});

const adminBulkCreateCountriesSchema = z.object({
    body: z
        .object({
            countries: z
                .array(
                    z.union([
                        z.string().trim().min(2).max(80),
                        z
                            .object({
                                name: z
                                    .string({ required_error: 'Country name is required' })
                                    .trim()
                                    .min(2, 'Country name must be at least 2 characters')
                                    .max(80, 'Country name cannot exceed 80 characters'),
                                code: z
                                    .string()
                                    .trim()
                                    .min(2, 'Country code must be at least 2 characters')
                                    .max(5, 'Country code cannot exceed 5 characters')
                                    .optional()
                                    .nullable()
                                    .or(z.literal(''))
                            })
                            .strict()
                    ])
                )
                .min(1, 'Provide at least 1 country')
                .max(250, 'Cannot add more than 250 countries at once')
                .transform((arr) => {
                    const seen = new Set();
                    const unique = [];
                    for (const item of arr) {
                        const name = typeof item === 'string' ? item : item.name;
                        const rawCode = typeof item === 'string' ? null : item.code;
                        const code =
                            rawCode && rawCode.trim().length > 0
                                ? rawCode.trim().toUpperCase()
                                : null;
                        const key = name.toLowerCase();
                        if (!seen.has(key)) {
                            seen.add(key);
                            unique.push({ name, code });
                        }
                    }
                    return unique;
                })
        })
        .strict()
});

const adminUpdateCountrySchema = z.object({
    params: z.object({
        countryId: objectIdSchema
    }),
    body: z
        .object({
            name: z
                .string()
                .trim()
                .min(2, 'Country name must be at least 2 characters long')
                .max(80, 'Country name cannot exceed 80 characters')
                .optional(),
            code: z
                .string()
                .trim()
                .max(5)
                .nullable()
                .optional()
                .transform((val) => (val === '' ? null : val ? val.toUpperCase() : val)),
            isActive: z.boolean().optional()
        })
        .strict()
        .refine((data) => Object.keys(data).length > 0, {
            message: 'At least one field (name, code, or isActive) is required to update'
        })
});

const adminListCountriesQuerySchema = z.object({
    query: z.object({
        page: z.coerce.number().int().min(1).optional().default(1),
        limit: z.coerce.number().int().min(1).max(250).optional().default(50),
        isActive: z
            .enum(['true', 'false'])
            .transform((val) => val === 'true')
            .optional(),
        search: z.string().trim().toLowerCase().optional()
    })
});

module.exports = {
    adminCreateCountrySchema,
    adminBulkCreateCountriesSchema,
    adminUpdateCountrySchema,
    adminListCountriesQuerySchema
};