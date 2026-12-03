const mongoose = require('mongoose');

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
        category: {
            type: String,
            required: [true, 'Category is required'],
            trim: true,
            index: true
        },
        subCategories: {
            type: [String],
            required: [true, 'At least one subcategory is required'],
            validate: {
                validator: function (arr) {
                    return Array.isArray(arr) && arr.length >= 1;
                },
                message: 'Please select at least 1 subcategory'
            },
            index: true
        },
        country: {
            type: String,
            required: [true, 'Country is required'],
            trim: true
        },
        // UI me "Country: United States +4 Others" dikhane ke liye
        otherCountriesCount: {
            type: Number,
            default: 0,
            min: 0
        },
        language: {
            type: String,
            default: 'English',
            trim: true
        },

        // --- SEO Metrics (Missing hone par null store honge) ---
        mozDA: { type: Number, default: null, min: 0, max: 100 },
        ahrefsDR: { type: Number, default: null, min: 0, max: 100 },
        semrushAS: { type: Number, default: null, min: 0, max: 100 },

        // Existing field + Semrush & Ahrefs split traffic for UI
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

        /* --- HOLD: Admin-Controlled Image, In-House & Landing Page Flags ---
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
        ------------------------------------------------------------------- */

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

websiteSchema.index({ sellerId: 1, domain: 1 }, { unique: true });

websiteSchema.index({ status: 1, category: 1, subCategories: 1, price: 1 });

/* --- HOLD: In-House & Landing Page Compound Index ---
websiteSchema.index({ status: 1, isInhouse: 1, showOnLandingPage: 1, createdAt: -1 });
------------------------------------------------------ */

module.exports = mongoose.models.Website || mongoose.model('Website', websiteSchema);