const mongoose = require('mongoose');

const countrySchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: [true, 'Country name is required'],
            trim: true,
            minlength: [2, 'Country name must be at least 2 characters'],
            maxlength: [80, 'Country name cannot exceed 80 characters']
        },
        code: {
            type: String,
            trim: true,
            uppercase: true,
            default: null
        },
        slug: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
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
            required: true
        }
    },
    { timestamps: true }
);

countrySchema.index(
    { name: 1 },
    { unique: true, collation: { locale: 'en', strength: 2 } }
);

module.exports =mongoose.model('Country', countrySchema);