const countryService = require('../../services/country.service');

const getCountriesDropdown = async (req, res, next) => {
    try {
        const data = await countryService.getActiveCountries();
        return res.status(200).json({
            success: true,
            statusCode: 200,
            message: 'Countries fetched successfully',
            data
        });
    } catch (error) {
        return next(error);
    }
};

const createCountry = async (req, res, next) => {
    try {
        const country = await countryService.adminCreateCountry(req.user._id, req.body);
        return res.status(201).json({
            success: true,
            statusCode: 201,
            message: 'Country created successfully',
            data: { country }
        });
    } catch (error) {
        return next(error);
    }
};

const bulkCreateCountries = async (req, res, next) => {
    try {
        const result = await countryService.adminBulkCreateCountries(
            req.user._id,
            req.body.countries
        );
        return res.status(201).json({
            success: true,
            statusCode: 201,
            message: `${result.insertedCount} country(s) created successfully`,
            data: result
        });
    } catch (error) {
        return next(error);
    }
};

const listCountries = async (req, res, next) => {
    try {
        const result = await countryService.adminListCountries(req.query);
        return res.status(200).json({
            success: true,
            statusCode: 200,
            message: 'Countries list fetched successfully',
            data: result
        });
    } catch (error) {
        return next(error);
    }
};

const updateCountry = async (req, res, next) => {
    try {
        const country = await countryService.adminUpdateCountry(
            req.params.countryId,
            req.body
        );
        return res.status(200).json({
            success: true,
            statusCode: 200,
            message: 'Country updated successfully',
            data: { country }
        });
    } catch (error) {
        return next(error);
    }
};

module.exports = {
    getCountriesDropdown,
    createCountry,
    bulkCreateCountries,
    listCountries,
    updateCountry
};