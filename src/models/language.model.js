const mongoose = require('mongoose');

const languageSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: [true, 'Language name is required'],
            trim: true,
            minlength: [2, 'Language name must be at least 2 characters'],
            maxlength: [60, 'Language name cannot exceed 60 characters']
        },
        code: {
            type: String,
            trim: true,
            lowercase: true,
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

languageSchema.index(
    { name: 1 },
    { unique: true, collation: { locale: 'en', strength: 2 } }
);

module.exports =mongoose.model('Language', languageSchema);