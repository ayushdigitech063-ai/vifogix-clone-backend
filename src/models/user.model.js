const mongoose = require('mongoose');
const { USER_ROLES } = require('../constants/roles.constant');

const userSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true
        },
        companyName: {
            type: String,
            trim: true,
            maxlength: 120,
            default: null
        },
        slug: {
            type: String,
            lowercase: true,
            trim: true,
            default: undefined
        },
        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
            index: true
        },
        password: {
            type: String,
            required: true
        },
        role: {
            type: String,
            enum: Object.values(USER_ROLES),
            default: USER_ROLES.BUYER
        },

        // Seller Public Profile Fields
        avatar: {
            type: String,
            trim: true,
            default: null
        },
        tagline: {
            type: String,
            trim: true,
            maxlength: 140,
            default: null
        },
        bio: {
            type: String,
            trim: true,
            maxlength: 1500,
            default: null
        },
        country: {
            type: String,
            trim: true,
            default: null
        },
        city: {
            type: String,
            trim: true,
            default: null
        },
        specializations: {
            type: [String],
            default: []
        },
        experienceYears: {
            type: Number,
            min: 0,
            max: 50,
            default: 0
        },
        responseTime: {
            type: String,
            trim: true,
            maxlength: 60,
            default: 'Within 24 hours'
        },
        websiteUrl: {
            type: String,
            trim: true,
            default: null
        },

        // Social Profiles (Used for Seller Identity Verification & Public Seller Card)
        socialProfiles: {
            type: {
                _id: false,
                linkedin: { type: String, trim: true, default: null },
                facebook: { type: String, trim: true, default: null },
                instagram: { type: String, trim: true, default: null },
                twitter: { type: String, trim: true, default: null },
                youtube: { type: String, trim: true, default: null }
            },
            default: () => ({
                linkedin: null,
                facebook: null,
                instagram: null,
                twitter: null,
                youtube: null
            })
        },

        // Public Profile Privacy Controls
        showEmailPublicly: {
            type: Boolean,
            default: true
        },
        showSocialLinksPublicly: {
            type: Boolean,
            default: true
        },

        status: {
            type: String,
            enum: ['ACTIVE', 'SUSPENDED', 'PENDING', 'REJECTED'],
            default: 'ACTIVE'
        },
        isDeleted: {
            type: Boolean,
            default: false,
            index: true
        },
        deletedAt: {
            type: Date,
            default: null
        },
        refreshToken: {
            type: String,
            default: null
        }
    },
    { timestamps: true }
);

userSchema.index(
    { slug: 1 },
    {
        unique: true,
        partialFilterExpression: { slug: { $type: 'string' } }
    }
);
userSchema.index( { role: 1 }, { unique: true, partialFilterExpression: { role: { $in: [USER_ROLES.ADMIN, USER_ROLES.PACKAGE_MANAGER] } } } );

module.exports = mongoose.model('User', userSchema);