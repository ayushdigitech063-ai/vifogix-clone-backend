const mongoose = require('mongoose');

const websiteCategoryGroupSchema = new mongoose.Schema(
    {
        category: {
            type: String,
            required: [true, 'Category name is required'],
            trim: true
        },
        subCategories: {
            type: [String],
            required: [true, 'At least 1 subcategory is required'],
            validate: {
                validator: (arr) => Array.isArray(arr) && arr.length > 0,
                message: 'Each category must have at least 1 subcategory'
            }
        }
    },
    { _id: false }
);

const websiteSchema = new mongoose.Schema(
    {
        sellerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            index: true
        },
        domain: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
            index: true
        },
        slug: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
            index: true
        },
        categories: {
            type: [websiteCategoryGroupSchema],
            required: [true, 'At least 1 category with subcategories is required'],
            validate: {
                validator: (arr) => Array.isArray(arr) && arr.length > 0,
                message: 'At least 1 category is required'
            }
        },
        country: {
            type: String,
            required: [true, 'Primary country is required'],
            trim: true,
            index: true
        },
        otherCountries: {
            type: [String],
            default: [],
            index: true
        },
        // Auto-calculated from otherCountries.length for UI display (e.g., "United States +4 Others")
        otherCountriesCount: {
            type: Number,
            default: 0,
            min: 0
        },
        languages: {
            type: [String],
            required: [true, 'At least one language is required'],
            validate: {
                validator: function (arr) {
                    return Array.isArray(arr) && arr.length >= 1;
                },
                message: 'Please select at least 1 language'
            },
            index: true
        },

        // --- SEO Metrics (Stored as null when missing) ---
        mozDA: { type: Number, default: null, min: 0, max: 100 },
        ahrefsDR: { type: Number, default: null, min: 0, max: 100 },
        semrushAS: { type: Number, default: null, min: 0, max: 100 },

        // Existing traffic field + Semrush & Ahrefs split traffic for UI
        monthlyTraffic: { type: String, default: null },
        semrushTraffic: { type: String, default: null }, // e.g., "120.8M"
        ahrefsTraffic: { type: String, default: null },  // e.g., "75.9M"

        followedBacklinks: { type: String, default: null },   // e.g., "266.8M"
        noFollowedBacklinks: { type: String, default: null }, // e.g., "55.9M"

        domainAge: { type: String, default: null },

        totalDeals: {
            type: Number,
            default: 0,
            min: 0
        },

        // --- Primary Seller Commercial Terms & Pitch ---
        price: {
            type: Number,
            required: true,
            min: [5, 'Price must be at least $5'],
            max: [20000, 'Price cannot exceed $20,000']
        },
        contentWritingPrice: {
            type: Number,
            default: 0,
            min: 0
        },
        linkInsertionPrice: {
            type: Number,
            default: null,
            min: [0, 'Link insertion price cannot be negative']
        },
        turnaroundDays: {
            type: Number,
            default: 3,
            min: [1, 'Turnaround days must be at least 1'],
            max: [30, 'Turnaround days cannot exceed 30']
        },
        maxLinksAllowed: {
            type: Number,
            default: 2,
            min: 1,
            max: 5
        },
        linkType: {
            type: String,
            enum: ['DoFollow', 'NoFollow'],
            default: 'DoFollow'
        },
        samplePostUrl: {
            type: String,
            default: null,
            trim: true
        },
        description: {
            type: String,
            default: null,
            trim: true,
            maxlength: [1000, 'Description cannot exceed 1000 characters']
        },
        // --- Restricted Niche Acceptance Flags (Default false = Not Allowed) ---
        allowAdult: {
            type: Boolean,
            default: false,
            index: true
        },
        allowGambling: {
            type: Boolean,
            default: false,
            index: true
        },
        allowCasinoBetting: {
            type: Boolean,
            default: false,
            index: true
        },

        // --- Admin-Controlled Image, In-House & Landing Page Flags ---
        thumbnail: {
            type: String,
            default: null,
            trim: true
        },
        isInhouse: {
            type: Boolean,
            default: false,
            index: true
        },
        showOnLandingPage: {
            type: Boolean,
            default: false,
            index: true
        },

        // --- Verification & Admin Status ---
        isVerified: {
            type: Boolean,
            default: false,
            index: true
        },
        status: {
            type: String,
            enum: ['PENDING_VERIFICATION', 'ACTIVE', 'REJECTED', 'SUSPENDED'],
            default: 'PENDING_VERIFICATION',
            index: true
        },
        adminReviewNotes: {
            type: String,
            default: null
        },
        verifiedAt: {
            type: Date,
            default: null
        }
    },
    { timestamps: true }
);

// Marketplace filtering indexes (separate indexes on nested arrays to avoid MongoDB parallel array index error)
websiteSchema.index({ 'categories.category': 1 });
websiteSchema.index({ 'categories.subCategories': 1 });
websiteSchema.index({ status: 1, price: 1 });

// In-House & Landing Page compound index
websiteSchema.index({ status: 1, isInhouse: 1, showOnLandingPage: 1, createdAt: -1 });

module.exports = mongoose.models.Website || mongoose.model('Website', websiteSchema);