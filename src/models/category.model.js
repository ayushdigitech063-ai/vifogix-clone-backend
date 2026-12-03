const mongoose = require('mongoose');

const subCategorySchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: [true, 'Subcategory name is required'],
            trim: true
        },
        slug: {
            type: String,
            required: true,
            lowercase: true,
            trim: true
        },
        status: {
            type: String,
            enum: ['PENDING', 'APPROVED', 'REJECTED'],
            default: 'APPROVED'
        },
        isActive: {
            type: Boolean,
            default: true
        },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },
        createdByRole: {
            type: String,
            enum: ['ADMIN', 'SELLER'],
            default: 'ADMIN'
        },
        adminReviewNotes: {
            type: String,
            default: null,
            trim: true
        },
        reviewedAt: {
            type: Date,
            default: null
        }
    },
    { timestamps: true }
);

const categorySchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: [true, 'Category name is required'],
            trim: true
        },
        slug: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
            index: true
        },
        subCategories: {
            type: [subCategorySchema],
            default: []
        },
        status: {
            type: String,
            enum: ['PENDING', 'APPROVED', 'REJECTED'],
            default: 'APPROVED',
            index: true
        },
        isActive: {
            type: Boolean,
            default: true,
            index: true
        },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null,
            index: true
        },
        createdByRole: {
            type: String,
            enum: ['ADMIN', 'SELLER'],
            default: 'ADMIN'
        },
        adminReviewNotes: {
            type: String,
            default: null,
            trim: true
        },
        reviewedAt: {
            type: Date,
            default: null
        }
    },
    { timestamps: true }
);

// Case-insensitive unique category name index ("Technology" vs "technology" duplicate blocked)
categorySchema.index(
    { name: 1 },
    { unique: true, collation: { locale: 'en', strength: 2 } }
);

// Public / Seller dropdown aur Admin pending review list ke liye compound indexes
categorySchema.index({ status: 1, isActive: 1, name: 1 });
categorySchema.index({ 'subCategories.status': 1, 'subCategories.isActive': 1 });

module.exports = mongoose.model('Category', categorySchema);