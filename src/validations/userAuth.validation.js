const { z } = require('zod');
const { USER_ROLES } = require('../constants/roles.constant');

// Helper: URL ya username me se clean slug nikaalne ke liye
const extractUsernameSlug = (input) => {
    if (!input || typeof input !== 'string') return '';
    let val = input.trim();

    val = val.replace(/^https?:\/\//i, '');
    val = val.replace(
        /^(?:[a-z0-9_-]+\.)*(?:linkedin\.com|facebook\.com|instagram\.com|twitter\.com|x\.com|youtube\.com)\/?/i,
        ''
    );
    val = val.replace(/^in\//i, '');
    val = val.replace(/^profile\.php\?id=/i, '');
    val = val.replace(/^@/, '');
    val = val.split(/[?#]/)[0].replace(/\/+$/, '');

    return val;
};

// LinkedIn: 3–100 chars (letters, numbers, hyphens) -> canonical URL
const linkedinUrlSchema = z
    .string()
    .trim()
    .transform((val) => (val === '' ? null : val))
    .nullable()
    .optional()
    .superRefine((val, ctx) => {
        if (!val) return;
        const slug = extractUsernameSlug(val);
        if (slug.length < 3 || slug.length > 100 || !/^[a-zA-Z0-9-]+$/.test(slug)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'Invalid LinkedIn profile URL or username'
            });
        }
    })
    .transform((val) => (val ? `https://linkedin.com/in/${extractUsernameSlug(val)}` : null));

// Facebook: min 3 chars (letters, numbers, periods, hyphens) -> canonical URL
const facebookUrlSchema = z
    .string()
    .trim()
    .transform((val) => (val === '' ? null : val))
    .nullable()
    .optional()
    .superRefine((val, ctx) => {
        if (!val) return;
        const slug = extractUsernameSlug(val);
        if (slug.length < 3 || !/^[a-zA-Z0-9.-]+$/.test(slug)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'Invalid Facebook profile URL or username'
            });
        }
    })
    .transform((val) => (val ? `https://facebook.com/${extractUsernameSlug(val)}` : null));

// Instagram: 1–30 chars (no leading/trailing period) -> canonical URL
const instagramUrlSchema = z
    .string()
    .trim()
    .transform((val) => (val === '' ? null : val))
    .nullable()
    .optional()
    .superRefine((val, ctx) => {
        if (!val) return;
        const slug = extractUsernameSlug(val);
        if (
            slug.length < 1 ||
            slug.length > 30 ||
            slug.startsWith('.') ||
            slug.endsWith('.') ||
            !/^[a-zA-Z0-9._]+$/.test(slug)
        ) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'Invalid Instagram profile URL or username'
            });
        }
    })
    .transform((val) => (val ? `https://instagram.com/${extractUsernameSlug(val)}` : null));

// Twitter / X: 1–15 chars (letters, numbers, underscores) -> canonical URL
const twitterUrlSchema = z
    .string()
    .trim()
    .transform((val) => (val === '' ? null : val))
    .nullable()
    .optional()
    .superRefine((val, ctx) => {
        if (!val) return;
        const slug = extractUsernameSlug(val);
        if (slug.length < 1 || slug.length > 15 || !/^[a-zA-Z0-9_]+$/.test(slug)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'Invalid Twitter/X profile URL or username'
            });
        }
    })
    .transform((val) => (val ? `https://x.com/${extractUsernameSlug(val)}` : null));

// YouTube: 3–60 chars -> canonical URL
const youtubeUrlSchema = z
    .string()
    .trim()
    .transform((val) => (val === '' ? null : val))
    .nullable()
    .optional()
    .superRefine((val, ctx) => {
        if (!val) return;
        const slug = extractUsernameSlug(val);
        if (slug.length < 3 || slug.length > 60 || !/^[a-zA-Z0-9._-]+$/.test(slug)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'Invalid YouTube handle or URL'
            });
        }
    })
    .transform((val) => (val ? `https://youtube.com/@${extractUsernameSlug(val)}` : null));

// FormData me JSON string aaye (jaise socialProfiles ya specializations) toh parse karne ke liye
const parseJsonIfString = (val) => {
    if (typeof val === 'string') {
        const trimmed = val.trim();
        if (!trimmed) return undefined;
        try {
            return JSON.parse(trimmed);
        } catch {
            return val;
        }
    }
    return val;
};

// FormData me boolean string ("true"/"false") aaye toh boolean banane ke liye
const parseBooleanIfString = (val) => {
    if (typeof val === 'string') {
        if (val.toLowerCase() === 'true') return true;
        if (val.toLowerCase() === 'false') return false;
    }
    return val;
};

// 1. Register Schema (Supports JSON & multipart/form-data for optional avatar)
const registerUserSchema = z.object({
    body: z
        .object({
            name: z
                .string({ required_error: 'Name is required' })
                .trim()
                .min(2, { message: 'Name must be at least 2 characters long' }),
            companyName: z
                .string()
                .trim()
                .max(120, { message: 'Company name cannot exceed 120 characters' })
                .transform((val) => (val === '' ? null : val))
                .nullable()
                .optional(),
            city: z
                .string()
                .trim()
                .max(80, { message: 'City cannot exceed 80 characters' })
                .transform((val) => (val === '' ? null : val))
                .nullable()
                .optional(),
            email: z
                .string({ required_error: 'Email is required' })
                .trim()
                .toLowerCase()
                .email({ message: 'Invalid email address format' }),
            password: z
                .string({ required_error: 'Password is required' })
                .min(8, { message: 'Password must be at least 8 characters long' }),
            role: z
                .enum(['buyer', 'seller', USER_ROLES.BUYER, USER_ROLES.SELLER], {
                    errorMap: () => ({ message: 'Role must be either BUYER or SELLER' })
                })
                .transform((val) => val.toUpperCase()),
            socialProfiles: z.preprocess(
                parseJsonIfString,
                z
                    .object({
                        linkedin: linkedinUrlSchema,
                        facebook: facebookUrlSchema,
                        instagram: instagramUrlSchema
                    })
                    .optional()
                    .nullable()
            )
        })
        .refine(
            (data) => {
                if (data.role === USER_ROLES.SELLER) {
                    const profiles = data.socialProfiles || {};
                    return Boolean(profiles.linkedin || profiles.facebook || profiles.instagram);
                }
                return true;
            },
            {
                message: 'Seller registration requires at least one social media profile (LinkedIn, Facebook, or Instagram)',
                path: ['socialProfiles']
            }
        )
});

// 2. Login Schema
const loginUserSchema = z.object({
    body: z.object({
        email: z
            .string({ required_error: 'Email is required' })
            .trim()
            .toLowerCase()
            .email({ message: 'Invalid email address format' }),
        password: z
            .string({ required_error: 'Password is required' })
            .min(1, { message: 'Password is required' }),
        role: z.enum([USER_ROLES.BUYER, USER_ROLES.SELLER], {
            required_error: 'Role is required',
            invalid_type_error: 'Role must be either BUYER or SELLER'
        })
    })
});

// 3. Update User / Seller Profile Schema (PATCH /api/v1/auth/profile)
const updateProfileSchema = z.object({
    body: z.object({
        name: z
            .string()
            .trim()
            .min(2, { message: 'Name must be at least 2 characters long' })
            .max(80, { message: 'Name cannot exceed 80 characters' })
            .optional(),
        companyName: z
            .string()
            .trim()
            .max(120, { message: 'Company name cannot exceed 120 characters' })
            .transform((val) => (val === '' ? null : val))
            .nullable()
            .optional(),
        tagline: z
            .string()
            .trim()
            .max(140, { message: 'Tagline cannot exceed 140 characters' })
            .transform((val) => (val === '' ? null : val))
            .nullable()
            .optional(),
        bio: z
            .string()
            .trim()
            .max(1500, { message: 'Bio cannot exceed 1500 characters' })
            .transform((val) => (val === '' ? null : val))
            .nullable()
            .optional(),
        country: z
            .string()
            .trim()
            .max(80, { message: 'Country cannot exceed 80 characters' })
            .transform((val) => (val === '' ? null : val))
            .nullable()
            .optional(),
        city: z
            .string()
            .trim()
            .max(80, { message: 'City cannot exceed 80 characters' })
            .transform((val) => (val === '' ? null : val))
            .nullable()
            .optional(),
        specializations: z.preprocess(
            parseJsonIfString,
            z
                .array(z.string().trim().min(1).max(60))
                .max(15, { message: 'Maximum 15 specializations allowed' })
                .optional()
        ),
        experienceYears: z.coerce
            .number()
            .min(0, { message: 'Experience years cannot be negative' })
            .max(50, { message: 'Experience years cannot exceed 50' })
            .optional(),
        responseTime: z
            .string()
            .trim()
            .max(60, { message: 'Response time cannot exceed 60 characters' })
            .transform((val) => (val === '' ? 'Within 24 hours' : val))
            .optional(),
        websiteUrl: z
            .string()
            .trim()
            .transform((val) => (val === '' ? null : val))
            .nullable()
            .optional()
            .refine((val) => !val || /^https?:\/\/.+/i.test(val), {
                message: 'Website URL must start with http:// or https://'
            }),
        socialProfiles: z.preprocess(
            parseJsonIfString,
            z
                .object({
                    linkedin: linkedinUrlSchema,
                    facebook: facebookUrlSchema,
                    instagram: instagramUrlSchema,
                    twitter: twitterUrlSchema,
                    youtube: youtubeUrlSchema
                })
                .optional()
        ),
        showEmailPublicly: z.preprocess(parseBooleanIfString, z.boolean().optional()),
        showSocialLinksPublicly: z.preprocess(parseBooleanIfString, z.boolean().optional())
    })
});

module.exports = {
    registerUserSchema,
    loginUserSchema,
    updateProfileSchema
};