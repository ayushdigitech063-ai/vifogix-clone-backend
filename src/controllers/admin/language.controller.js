const languageService = require('../../services/language.service');

const getLanguagesDropdown = async (req, res, next) => {
    try {
        const data = await languageService.getActiveLanguages();
        return res.status(200).json({
            success: true,
            statusCode: 200,
            message: 'Languages fetched successfully',
            data
        });
    } catch (error) {
        return next(error);
    }
};

const createLanguage = async (req, res, next) => {
    try {
        const language = await languageService.adminCreateLanguage(req.user._id, req.body);
        return res.status(201).json({
            success: true,
            statusCode: 201,
            message: 'Language created successfully',
            data: { language }
        });
    } catch (error) {
        return next(error);
    }
};

const bulkCreateLanguages = async (req, res, next) => {
    try {
        const result = await languageService.adminBulkCreateLanguages(
            req.user._id,
            req.body.languages
        );
        return res.status(201).json({
            success: true,
            statusCode: 201,
            message: `${result.insertedCount} language(s) created successfully`,
            data: result
        });
    } catch (error) {
        return next(error);
    }
};

const listLanguages = async (req, res, next) => {
    try {
        const result = await languageService.adminListLanguages(req.query);
        return res.status(200).json({
            success: true,
            statusCode: 200,
            message: 'Languages list fetched successfully',
            data: result
        });
    } catch (error) {
        return next(error);
    }
};

const updateLanguage = async (req, res, next) => {
    try {
        const language = await languageService.adminUpdateLanguage(
            req.params.languageId,
            req.body
        );
        return res.status(200).json({
            success: true,
            statusCode: 200,
            message: 'Language updated successfully',
            data: { language }
        });
    } catch (error) {
        return next(error);
    }
};

module.exports = {
    getLanguagesDropdown,
    createLanguage,
    bulkCreateLanguages,
    listLanguages,
    updateLanguage
};