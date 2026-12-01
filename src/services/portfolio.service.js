const Portfolio = require('../models/portfolio.model');
const ApiError = require('../utils/ApiError');
const { DEFAULT_PORTFOLIO_CATEGORY } = require('../constants/portfolioCategories');
const {
    uploadOnCloudinary,
    deleteFromCloudinary,
    removeLocalFile
} = require('../utils/cloudinary');

// Helper: Title se collision-proof unique slug generate karne ke liye
const generateUniquePortfolioSlug = async (title, excludeId = null) => {
    const baseSlug = title
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9\s-]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');

    let slug = baseSlug || `project-${Date.now()}`;
    let counter = 1;

    while (true) {
        const query = { slug };
        if (excludeId) {
            query._id = { $ne: excludeId };
        }

        const existing = await Portfolio.findOne(query).select('_id').lean();
        if (!existing) {
            return slug;
        }

        counter++;
        slug = `${baseSlug}-${counter}`;
    }
};

// Helper: Identifier se query object banane ke liye (_id ya slug)
const buildIdentifierQuery = (identifier) => {
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(identifier);
    return isObjectId ? { _id: identifier } : { slug: identifier.toLowerCase() };
};

// Helper: Public response normalize karne ke liye
const formatPublicPortfolio = (project) => {
    const displayDomain = project.domainUrl
        ? project.domainUrl.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '')
        : '';

    return {
        _id: project._id,
        title: project.title,
        slug: project.slug,
        domainUrl: project.domainUrl,
        displayDomain,
        category: project.category || DEFAULT_PORTFOLIO_CATEGORY,
        subCategory: project.subCategory ?? null,
        thumbnail: project.thumbnail,
        description: project.description,
        inhouse: {
            DA: project.inhouse?.DA ?? null,
            PA: project.inhouse?.PA ?? null,
            SS: project.inhouse?.SS ?? null
        },
        order: project.order ?? 0
    };
};

// ============================================================================
// PUBLIC SERVICE FUNCTIONS
// ============================================================================

const getAllActiveProjects = async (category, subCategory) => {
    const filter = { isActive: true };
    if (category && category !== 'All') {
        filter.category = category;
    }
    if (subCategory && subCategory !== 'All') {
        filter.subCategory = subCategory;
    }

    const projects = await Portfolio.find(filter)
        .select('-isActive -isVerified -createdAt -updatedAt -__v')
        .sort({ order: 1, createdAt: -1 })
        .lean();

    return projects.map(formatPublicPortfolio);
};

const getPublicProjectBySlug = async (slug) => {
    const project = await Portfolio.findOne({
        slug: slug.toLowerCase(),
        isActive: true
    })
        .select('-isActive -isVerified -createdAt -updatedAt -__v')
        .lean();

    if (!project) {
        throw ApiError(404, 'Portfolio project not found');
    }

    return formatPublicPortfolio(project);
};

// ============================================================================
// ADMIN SERVICE FUNCTIONS
// ============================================================================

const getAllProjectsForAdmin = async (category, subCategory) => {
    const filter = {};
    if (category && category !== 'All') {
        filter.category = category;
    }
    if (subCategory && subCategory !== 'All') {
        filter.subCategory = subCategory;
    }

    return await Portfolio.find(filter)
        .select('-__v')
        .sort({ order: 1, createdAt: -1 });
};

const getAdminProjectByIdentifier = async (identifier) => {
    const query = buildIdentifierQuery(identifier);
    const project = await Portfolio.findOne(query).select('-__v');

    if (!project) {
        throw ApiError(404, 'Portfolio project not found');
    }

    return project;
};

const addProject = async (data, localFilePath) => {
    const imageSource = localFilePath || data.thumbnail;

    if (!imageSource) {
        throw ApiError(400, 'Thumbnail image file or valid image URL is strictly required');
    }

    const slug = await generateUniquePortfolioSlug(data.title);

    const thumbnailUrl = await uploadOnCloudinary(imageSource);
    if (!thumbnailUrl) {
        throw ApiError(400, 'Failed to process or upload image to Cloudinary');
    }

    const normalizedUrl = /^https?:\/\//i.test(data.domainUrl)
        ? data.domainUrl
        : `https://${data.domainUrl}`;

    try {
        const project = await Portfolio.create({
            title: data.title,
            slug,
            domainUrl: normalizedUrl,
            category: data.category || DEFAULT_PORTFOLIO_CATEGORY,
            subCategory: data.subCategory ?? null,
            thumbnail: thumbnailUrl,
            description: data.description,
            inhouse: {
                DA: data.inhouse?.DA ?? null,
                PA: data.inhouse?.PA ?? null,
                SS: data.inhouse?.SS ?? null
            },
            isVerified: data.isVerified ?? true,
            order: data.order ?? 0,
            isActive: data.isActive ?? true
        });

        return project;
    } catch (error) {
        await deleteFromCloudinary(thumbnailUrl);
        throw error;
    }
};

const updateProjectByIdentifier = async (identifier, updateData, localFilePath) => {
    const query = buildIdentifierQuery(identifier);
    const existingProject = await Portfolio.findOne(query);

    if (!existingProject) {
        removeLocalFile(localFilePath);
        throw ApiError(404, 'Portfolio project not found');
    }

    const payload = { ...updateData };

    if (payload.title && payload.title !== existingProject.title) {
        payload.slug = await generateUniquePortfolioSlug(payload.title, existingProject._id);
    }

    if (payload.domainUrl && !/^https?:\/\//i.test(payload.domainUrl)) {
        payload.domainUrl = `https://${payload.domainUrl}`;
    }

    if (payload.inhouse) {
        const currentInhouse = existingProject.inhouse?.toObject
            ? existingProject.inhouse.toObject()
            : existingProject.inhouse || { DA: null, PA: null, SS: null };

        payload.inhouse = {
            ...currentInhouse,
            ...payload.inhouse
        };
    }

    let newThumbnailUrl = null;
    const newImageSource = localFilePath || payload.thumbnail;

    if (newImageSource) {
        newThumbnailUrl = await uploadOnCloudinary(newImageSource);
        if (!newThumbnailUrl) {
            throw ApiError(400, 'Failed to process or upload new image to Cloudinary');
        }
        payload.thumbnail = newThumbnailUrl;
    }

    try {
        const updatedProject = await Portfolio.findByIdAndUpdate(
            existingProject._id,
            { $set: payload },
            { new: true, runValidators: true }
        );

        if (newThumbnailUrl && existingProject.thumbnail) {
            await deleteFromCloudinary(existingProject.thumbnail);
        }

        return updatedProject;
    } catch (error) {
        if (newThumbnailUrl) {
            await deleteFromCloudinary(newThumbnailUrl);
        }
        throw error;
    }
};

const toggleProjectStatus = async (identifier, isActive) => {
    const query = buildIdentifierQuery(identifier);
    const updatedProject = await Portfolio.findOneAndUpdate(
        query,
        { $set: { isActive } },
        { new: true, runValidators: true }
    ).select('-__v');

    if (!updatedProject) {
        throw ApiError(404, 'Portfolio project not found');
    }

    return updatedProject;
};

const deleteProjectByIdentifier = async (identifier) => {
    const query = buildIdentifierQuery(identifier);
    const existingProject = await Portfolio.findOne(query);

    if (!existingProject) {
        throw ApiError(404, 'Portfolio project not found');
    }

    if (existingProject.thumbnail) {
        await deleteFromCloudinary(existingProject.thumbnail);
    }

    await Portfolio.findByIdAndDelete(existingProject._id);
    return existingProject;
};

module.exports = {
    getAllActiveProjects,
    getPublicProjectBySlug,
    getAllProjectsForAdmin,
    getAdminProjectByIdentifier,
    addProject,
    updateProjectByIdentifier,
    toggleProjectStatus,
    deleteProjectByIdentifier
};