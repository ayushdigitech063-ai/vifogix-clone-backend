const Category = require('../models/category.model');
const Website = require('../models/website.model');
const ApiError = require('../utils/ApiError');

// Helper: Clean slug generator
const generateSlug = (text) =>
    text
        .toString()
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-');

// Helper: Ensure unique category slug in DB
const generateUniqueCategorySlug = async (name) => {
    const baseSlug = generateSlug(name) || `category-${Date.now()}`;
    let slug = baseSlug;
    let counter = 1;

    while (await Category.exists({ slug })) {
        slug = `${baseSlug}-${counter}`;
        counter += 1;
    }
    return slug;
};

// ============================================================================
// 1. PUBLIC / SELLER: Get All Approved & Active Categories
// ============================================================================
const getApprovedCategories = async () => {
    const categories = await Category.find({
        status: 'APPROVED',
        isActive: true
    })
        .select('name')
        .sort({ name: 1 })
        .lean();

    return {
        categories: categories.map((cat) => cat.name)
    };
};

// ============================================================================
// 2. PUBLIC / SELLER: Get Approved SubCategories by Category Name or Slug
// ============================================================================
const getApprovedSubCategoriesByCategory = async (categoryIdentifier) => {
    const queryValue = categoryIdentifier.trim();

    const category = await Category.findOne({
        status: 'APPROVED',
        isActive: true,
        $or: [
            { slug: queryValue.toLowerCase() },
            { name: { $regex: new RegExp(`^${queryValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } }
        ]
    })
        .select('name subCategories')
        .lean();

    if (!category) {
        throw ApiError(404, 'Category not found or not active');
    }

    const approvedSubCategories = (category.subCategories || [])
        .filter((sub) => sub.status === 'APPROVED' && sub.isActive === true)
        .map((sub) => sub.name);

    return {
        category: category.name,
        subCategories: approvedSubCategories
    };
};

// ============================================================================
// 3. SELLER: Request New Category + Optional SubCategories OR New SubCategories in Existing Category
// ============================================================================
const requestCategoryOrSubCategories = async (sellerId, payload) => {
    const { categoryId, categoryName, subCategories = [] } = payload;

    // CASE A: Existing Approved Category ke andar nayi SubCategories request karna
    if (categoryId) {
        const category = await Category.findById(categoryId);
        if (!category || category.status !== 'APPROVED' || !category.isActive) {
            throw ApiError(404, 'Selected category not found or is not approved');
        }

        const existingSubNames = new Set(
            category.subCategories.map((sub) => sub.name.trim().toLowerCase())
        );

        const duplicates = subCategories.filter((name) =>
            existingSubNames.has(name.trim().toLowerCase())
        );

        if (duplicates.length > 0) {
            throw ApiError(
                409,
                `These subcategories already exist or are pending review in '${category.name}': ${duplicates.join(', ')}`
            );
        }

        const newSubDocs = subCategories.map((subName) => ({
            name: subName.trim(),
            slug: generateSlug(subName),
            status: 'PENDING',
            isActive: true,
            createdBy: sellerId,
            createdByRole: 'SELLER'
        }));

        category.subCategories.push(...newSubDocs);
        await category.save();

        return category;
    }

    // CASE B: Bilkul nayi Category + Optional SubCategories request karna
    const existingCategory = await Category.findOne({ name: categoryName.trim() }).collation({
        locale: 'en',
        strength: 2
    });

    if (existingCategory) {
        if (existingCategory.status === 'APPROVED') {
            throw ApiError(
                409,
                `Category '${existingCategory.name}' already exists. Please select it and request new subcategories inside it.`
            );
        }
        if (existingCategory.status === 'PENDING') {
            throw ApiError(
                409,
                `Category '${existingCategory.name}' is already submitted and awaiting admin review.`
            );
        }
        throw ApiError(
            409,
            `Category '${existingCategory.name}' was previously rejected by admin.`
        );
    }

    const slug = await generateUniqueCategorySlug(categoryName);

    const newCategory = await Category.create({
        name: categoryName.trim(),
        slug,
        status: 'PENDING',
        isActive: true,
        createdBy: sellerId,
        createdByRole: 'SELLER',
        subCategories: subCategories.map((subName) => ({
            name: subName.trim(),
            slug: generateSlug(subName),
            status: 'PENDING',
            isActive: true,
            createdBy: sellerId,
            createdByRole: 'SELLER'
        }))
    });

    return newCategory;
};

// ============================================================================
// 4. SELLER: Get Own Requested Categories & SubCategories Status
// ============================================================================
const getSellerCategoryRequests = async (sellerId) => {
    const categories = await Category.find({
        $or: [
            { createdBy: sellerId, createdByRole: 'SELLER' },
            { 'subCategories.createdBy': sellerId, 'subCategories.createdByRole': 'SELLER' }
        ]
    })
        .sort({ updatedAt: -1 })
        .lean();

    return categories.map((cat) => {
        const isCategoryOwner = String(cat.createdBy) === String(sellerId);
        return {
            _id: cat._id,
            name: cat.name,
            slug: cat.slug,
            status: cat.status,
            adminReviewNotes: isCategoryOwner ? cat.adminReviewNotes : null,
            createdAt: cat.createdAt,
            subCategories: isCategoryOwner
                ? cat.subCategories
                : cat.subCategories.filter((sub) => String(sub.createdBy) === String(sellerId))
        };
    });
};

// ============================================================================
// 5. ADMIN: Create New Category + Optional SubCategories (Auto-Approved)
// ============================================================================
const adminCreateCategory = async (adminId, payload) => {
    const { name, subCategories = [], isActive = true } = payload;

    const existing = await Category.findOne({ name: name.trim() }).collation({
        locale: 'en',
        strength: 2
    });

    if (existing) {
        throw ApiError(409, `Category '${existing.name}' already exists`);
    }

    const slug = await generateUniqueCategorySlug(name);
    const now = new Date();

    const category = await Category.create({
        name: name.trim(),
        slug,
        status: 'APPROVED',
        isActive,
        createdBy: adminId,
        createdByRole: 'ADMIN',
        reviewedAt: now,
        subCategories: subCategories.map((subName) => ({
            name: subName.trim(),
            slug: generateSlug(subName),
            status: 'APPROVED',
            isActive: true,
            createdBy: adminId,
            createdByRole: 'ADMIN',
            reviewedAt: now
        }))
    });

    return category;
};

// ============================================================================
// 6. ADMIN: Add New Auto-Approved SubCategories to Existing Category
// ============================================================================
const adminAddSubCategories = async (adminId, categoryId, subCategories) => {
    const category = await Category.findById(categoryId);
    if (!category) {
        throw ApiError(404, 'Category not found');
    }

    const existingSubNames = new Set(
        category.subCategories.map((sub) => sub.name.trim().toLowerCase())
    );

    const duplicates = subCategories.filter((name) =>
        existingSubNames.has(name.trim().toLowerCase())
    );

    if (duplicates.length > 0) {
        throw ApiError(
            409,
            `Duplicate subcategories in '${category.name}': ${duplicates.join(', ')}`
        );
    }

    const now = new Date();
    const newSubs = subCategories.map((subName) => ({
        name: subName.trim(),
        slug: generateSlug(subName),
        status: 'APPROVED',
        isActive: true,
        createdBy: adminId,
        createdByRole: 'ADMIN',
        reviewedAt: now
    }));

    category.subCategories.push(...newSubs);
    await category.save();

    return category;
};

// ============================================================================
// 7. ADMIN: List All Categories (With Filters & Pagination)
// ============================================================================
const adminListCategories = async (query) => {
    const { page = 1, limit = 20, status, createdByRole, hasPendingSubCategories, search } = query;

    const filter = {};
    if (status) filter.status = status;
    if (createdByRole) filter.createdByRole = createdByRole;
    if (hasPendingSubCategories) {
        filter['subCategories.status'] = 'PENDING';
    }
    if (search) {
        filter.$or = [
            { name: { $regex: search, $options: 'i' } },
            { 'subCategories.name': { $regex: search, $options: 'i' } }
        ];
    }

    const skip = (page - 1) * limit;

    const [categories, total] = await Promise.all([
        Category.find(filter)
            .populate('createdBy', 'name email role')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        Category.countDocuments(filter)
    ]);

    return {
        categories,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
        }
    };
};

// ============================================================================
// 8. ADMIN: Review Category & SubCategories
// ============================================================================
const adminReviewCategory = async (categoryId, payload) => {
    const { status, approveAllSubCategories = false, approvedSubCategoryIds = [], adminReviewNotes = null } = payload;

    const category = await Category.findById(categoryId);
    if (!category) {
        throw ApiError(404, 'Category not found');
    }

    // Safety Guard: Pehle se APPROVED category ko galti se category-level reject hone se bachao
    if (status === 'REJECTED' && category.status === 'APPROVED') {
        throw ApiError(
            400,
            'This category is already APPROVED. To reject newly requested subcategories inside it, review the individual subcategory instead.'
        );
    }

    const now = new Date();

    // SCENARIO 1: Direct Reject Pending Category & Sync Reject Linked Pending Websites
    if (status === 'REJECTED') {
        category.status = 'REJECTED';
        category.isActive = false;
        category.adminReviewNotes = adminReviewNotes;
        category.reviewedAt = now;

        category.subCategories.forEach((sub) => {
            if (sub.status === 'PENDING') {
                sub.status = 'REJECTED';
                sub.isActive = false;
                sub.adminReviewNotes = adminReviewNotes || 'Parent category was rejected';
                sub.reviewedAt = now;
            }
        });

        await category.save();

        // Sync: Is rejected category par pending websites ko bhi auto-reject kar do (categories array schema)
        await Website.updateMany(
            { 'categories.category': category.name, status: 'PENDING_VERIFICATION' },
            {
                $set: {
                    status: 'REJECTED',
                    isVerified: false,
                    adminReviewNotes:
                        adminReviewNotes ||
                        `Listing rejected because requested category '${category.name}' was rejected by admin.`
                }
            }
        );

        return {
            category,
            summary: {
                categoryStatus: 'REJECTED',
                approvedSubCategories: 0,
                discardedSubCategories: category.subCategories.length
            }
        };
    }

    // SCENARIO 2 & 3: Approve Category (All OR Selective SubCategories)
    const approvedSet = new Set(approvedSubCategoryIds.map(String));

    if (!approveAllSubCategories) {
        const existingSubIds = new Set(category.subCategories.map((sub) => String(sub._id)));
        const invalidIds = [...approvedSet].filter((id) => !existingSubIds.has(id));

        if (invalidIds.length > 0) {
            throw ApiError(
                400,
                `Invalid subcategory IDs for category '${category.name}': ${invalidIds.join(', ')}`
            );
        }
    }

    category.status = 'APPROVED';
    category.isActive = true;
    category.adminReviewNotes = adminReviewNotes;
    category.reviewedAt = now;

    let approvedCount = 0;
    let discardedCount = 0;

    category.subCategories.forEach((sub) => {
        const subId = String(sub._id);

        if (approveAllSubCategories || approvedSet.has(subId)) {
            sub.status = 'APPROVED';
            sub.isActive = true;
            sub.reviewedAt = now;
            approvedCount += 1;
        } else if (sub.status === 'PENDING') {
            sub.status = 'REJECTED';
            sub.isActive = false;
            sub.adminReviewNotes = adminReviewNotes || 'Discarded during category review';
            sub.reviewedAt = now;
            discardedCount += 1;
        }
    });

    await category.save();

    return {
        category,
        summary: {
            categoryStatus: 'APPROVED',
            approvedSubCategories: approvedCount,
            discardedSubCategories: discardedCount
        }
    };
};

// ============================================================================
// 9. ADMIN: Review / Toggle Single SubCategory
// ============================================================================
const adminReviewSubCategory = async (categoryId, subCategoryId, payload) => {
    const category = await Category.findById(categoryId);
    if (!category) {
        throw ApiError(404, 'Category not found');
    }

    const subCategory = category.subCategories.id(subCategoryId);
    if (!subCategory) {
        throw ApiError(404, 'Subcategory not found');
    }

    if (payload.status) {
        subCategory.status = payload.status;
        subCategory.isActive = payload.status === 'APPROVED';
        subCategory.reviewedAt = new Date();
    }
    if (typeof payload.isActive === 'boolean') {
        subCategory.isActive = payload.isActive;
    }
    if (payload.adminReviewNotes !== undefined) {
        subCategory.adminReviewNotes = payload.adminReviewNotes;
    }

    await category.save();
    return category;
};

// ============================================================================
// 10. ADMIN: Update Category Name or Active Toggle (+ Auto-Sync Websites on Rename)
// ============================================================================
const adminUpdateCategory = async (categoryId, payload) => {
    const category = await Category.findById(categoryId);
    if (!category) {
        throw ApiError(404, 'Category not found');
    }

    const oldCategoryName = category.name;

    if (payload.name && payload.name.trim().toLowerCase() !== category.name.toLowerCase()) {
        const duplicate = await Category.findOne({
            _id: { $ne: categoryId },
            name: payload.name.trim()
        }).collation({ locale: 'en', strength: 2 });

        if (duplicate) {
            throw ApiError(409, `Category '${duplicate.name}' already exists`);
        }

        category.name = payload.name.trim();
        category.slug = await generateUniqueCategorySlug(payload.name);
    }

    if (typeof payload.isActive === 'boolean') {
        category.isActive = payload.isActive;
    }

    await category.save();

    // Sync: Agar category rename hui ho toh saari linked websites ke categories array mein naam update kar do
    if (oldCategoryName !== category.name) {
        await Website.updateMany(
            { 'categories.category': oldCategoryName },
            { $set: { 'categories.$[elem].category': category.name } },
            { arrayFilters: [{ 'elem.category': oldCategoryName }] }
        );
    }

    return category;
};

module.exports = {
    getApprovedCategories,
    getApprovedSubCategoriesByCategory,
    requestCategoryOrSubCategories,
    getSellerCategoryRequests,
    adminCreateCategory,
    adminAddSubCategories,
    adminListCategories,
    adminReviewCategory,
    adminReviewSubCategory,
    adminUpdateCategory
};