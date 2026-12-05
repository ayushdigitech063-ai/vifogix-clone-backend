const { z } = require('zod');

const objectIdSchema = z
    .string({ required_error: 'ID is required', invalid_type_error: 'ID must be a string' })
    .trim()
    .regex(/^[0-9a-fA-F]{24}$/, 'Invalid MongoDB ObjectId format');

const adminCreateLanguageSchema = z.object({
    body: z
        .object({
            name: z
                .string({ required_error: 'Language name is required' })
                .trim()
                .min(2, 'Language name must be at least 2 characters long')
                .max(60, 'Language name cannot exceed 60 characters'),
            code: z
                .string()
                .trim()
                .min(2, 'Language code must be at least 2 characters')
                .max(10, 'Language code cannot exceed 10 characters')
                .optional()
                .nullable()
                .or(z.literal(''))
                .transform((val) => (val && val.length > 0 ? val.toLowerCase() : null)),
            isActive: z.boolean().optional().default(true)
        })
        .strict()
});

const adminBulkCreateLanguagesSchema = z.object({
    body: z
        .object({
            languages: z
                .array(
                    z.union([
                        z.string().trim().min(2).max(60),
                        z
                            .object({
                                name: z
                                    .string({ required_error: 'Language name is required' })
                                    .trim()
                                    .min(2, 'Language name must be at least 2 characters')
                                    .max(60, 'Language name cannot exceed 60 characters'),
                                code: z
                                    .string()
                                    .trim()
                                    .min(2, 'Language code must be at least 2 characters')
                                    .max(10, 'Language code cannot exceed 10 characters')
                                    .optional()
                                    .nullable()
                                    .or(z.literal(''))
                            })
                            .strict()
                    ])
                )
                .min(1, 'Provide at least 1 language')
                .max(100, 'Cannot add more than 100 languages at once')
                .transform((arr) => {
                    const seen = new Set();
                    const unique = [];
                    for (const item of arr) {
                        const name = typeof item === 'string' ? item : item.name;
                        const rawCode = typeof item === 'string' ? null : item.code;
                        const code =
                            rawCode && rawCode.trim().length > 0
                                ? rawCode.trim().toLowerCase()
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

const adminUpdateLanguageSchema = z.object({
    params: z.object({
        languageId: objectIdSchema
    }),
    body: z
        .object({
            name: z
                .string()
                .trim()
                .min(2, 'Language name must be at least 2 characters long')
                .max(60, 'Language name cannot exceed 60 characters')
                .optional(),
            code: z
                .string()
                .trim()
                .max(10)
                .nullable()
                .optional()
                .transform((val) => (val === '' ? null : val ? val.toLowerCase() : val)),
            isActive: z.boolean().optional()
        })
        .strict()
        .refine((data) => Object.keys(data).length > 0, {
            message: 'At least one field (name, code, or isActive) is required to update'
        })
});

const adminListLanguagesQuerySchema = z.object({
    query: z.object({
        page: z.coerce.number().int().min(1).optional().default(1),
        limit: z.coerce.number().int().min(1).max(200).optional().default(50),
        isActive: z
            .enum(['true', 'false'])
            .transform((val) => val === 'true')
            .optional(),
        search: z.string().trim().toLowerCase().optional()
    })
});

module.exports = {
    adminCreateLanguageSchema,
    adminBulkCreateLanguagesSchema,
    adminUpdateLanguageSchema,
    adminListLanguagesQuerySchema
};