const mongoose = require('mongoose');

const placementRequestSubSchema = new mongoose.Schema(
    {
        requestType: {
            type: String,
            enum: ['NONE', 'SPONSORED', 'TOP_SELLERS'],
            default: 'NONE'
        },
        status: {
            type: String,
            enum: ['NONE', 'PENDING', 'APPROVED', 'REJECTED'],
            default: 'NONE',
            index: true
        },
        requestedAt: {
            type: Date,
            default: null
        },
        reviewedAt: {
            type: Date,
            default: null
        },
        sellerNote: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500
        },
        adminNote: {
            type: String,
            default: null,
            trim: true,
            maxlength: 500
        }
    },
    { _id: false }
);

const websiteListingSchema = new mongoose.Schema(
    {
        websiteId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Website',
            required: [true, 'Website reference is required'],
            index: true
        },
        sellerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: [true, 'Seller reference is required'],
            index: true
        },

        price: {
            type: Number,
            required: [true, 'Guest post publishing price is required'],
            min: [5, 'Price must be at least $5'],
            max: [20000, 'Price cannot exceed $20,000']
        },
        contentWritingPrice: {
            type: Number,
            default: 0,
            min: [0, 'Content writing price cannot be negative']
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
            min: [1, 'Minimum 1 link must be allowed'],
            max: [5, 'Maximum 5 links are allowed']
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

        // --- Sponsored Slots (Max 3), Top Buyers Display Order & Seller Placement Request ---
        isSponsored: {
            type: Boolean,
            default: false,
            index: true
        },
        sponsoredOrder: {
            type: Number,
            default: null,
            min: 1,
            max: 3
        },
        displayOrder: {
            type: Number,
            default: null,
            min: 1,
            index: true
        },
        isOfferVisible: {
            type: Boolean,
            default: true,
            index: true
        },
        placementRequest: {
            type: placementRequestSubSchema,
            default: () => ({})
        },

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
            default: null,
            trim: true
        },
        verifiedAt: {
            type: Date,
            default: null
        }
    },
    { timestamps: true }
);

websiteListingSchema.index({ websiteId: 1, sellerId: 1 }, { unique: true });
websiteListingSchema.index({ websiteId: 1, status: 1, isVerified: 1, price: 1 });

module.exports = mongoose.model('WebsiteListing', websiteListingSchema);