const mongoose = require('mongoose');
const {
    DEFAULT_PORTFOLIO_CATEGORY,
    VALID_PORTFOLIO_CATEGORIES
} = require('../constants/portfolioCategories');

const portfolioSchema = new mongoose.Schema(
    {
        title: {
            type: String,
            required: true,
            trim: true
        },
        slug: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true
        },
        domainUrl: {
            type: String,
            required: true,
            trim: true
        },
        category: {
            type: String,
            enum: VALID_PORTFOLIO_CATEGORIES,
            default: DEFAULT_PORTFOLIO_CATEGORY,
            trim: true,
            index: true
        },
        subCategory: {
            type: String,
            default: null,
            trim: true,
            index: true
        },
        thumbnail: {
            type: String,
            required: true
        },
        description: {
            type: String,
            required: true,
            trim: true
        },
        inhouse: {
            DA: { type: Number, default: null, min: 0, max: 100 },
            PA: { type: Number, default: null, min: 0, max: 100 },
            SS: { type: Number, default: null, min: 0, max: 100 }
        },
        isVerified: {
            type: Boolean,
            default: true
        },
        order: {
            type: Number,
            default: 0
        },
        isActive: {
            type: Boolean,
            default: true,
            index: true
        }
    },
    {
        timestamps: true,
        toJSON: { virtuals: true },
        toObject: { virtuals: true }
    }
);

portfolioSchema.virtual('displayDomain').get(function () {
    if (!this.domainUrl) return '';
    return this.domainUrl
        .replace(/^https?:\/\//i, '')
        .replace(/^www\./i, '')
        .replace(/\/+$/, '');
});

module.exports = mongoose.model('Portfolio', portfolioSchema);