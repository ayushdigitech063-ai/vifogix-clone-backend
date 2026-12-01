const PORTFOLIO_CATEGORIES = {
    General: [
        'Biography',
        'Business Story',
        'News & Media',
        'Technology',
        'Lifestyle',
        'Other'
    ]
};

const DEFAULT_PORTFOLIO_CATEGORY = 'General';
const VALID_PORTFOLIO_CATEGORIES = Object.keys(PORTFOLIO_CATEGORIES);

module.exports = {
    PORTFOLIO_CATEGORIES,
    DEFAULT_PORTFOLIO_CATEGORY,
    VALID_PORTFOLIO_CATEGORIES
};
