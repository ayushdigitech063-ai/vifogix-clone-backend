const Cart = require('../models/cart.model');
const Website = require('../models/website.model');
const WebsiteListing = require('../models/websiteListing.model');
const ApiError = require('../utils/ApiError');

// Helper: Format Cart with Live Offer Price (Master Website OR Specific Competing Listing) & Totals
const formatCartResponse = async (buyerId) => {
    const cart = await Cart.findOne({ buyerId })
        .populate({
            path: 'items.websiteId',
            select: 'domain slug categories country otherCountries languages price contentWritingPrice linkInsertionPrice turnaroundDays maxLinksAllowed linkType mozDA ahrefsDR semrushAS status isVerified sellerId'
        })
        .populate({
            path: 'items.listingId',
            select: 'websiteId sellerId price contentWritingPrice linkInsertionPrice turnaroundDays maxLinksAllowed linkType status isVerified'
        })
        .populate({
            path: 'items.sellerId',
            select: 'name companyName slug avatar responseTime status isDeleted'
        })
        .lean();

    if (!cart || cart.items.length === 0) {
        return {
            cartId: cart?._id || null,
            items: [],
            summary: {
                totalItems: 0,
                totalQuantity: 0,
                subtotal: 0,
                unavailableItemsCount: 0
            }
        };
    }

    let subtotal = 0;
    let totalQuantity = 0;
    let unavailableItemsCount = 0;

    const formattedItems = cart.items.map((item) => {
        const site = item.websiteId;
        const listing = item.listingId;
        const seller = item.sellerId;

        const isMasterWebsiteActive = Boolean(site && site.status === 'ACTIVE' && site.isVerified);
        const isSellerActive = Boolean(seller && seller.status === 'ACTIVE' && !seller.isDeleted);
        const isOfferActive = listing
            ? Boolean(
                  isMasterWebsiteActive &&
                      isSellerActive &&
                      listing.status === 'ACTIVE' &&
                      listing.isVerified &&
                      String(listing.websiteId) === String(site._id)
              )
            : Boolean(isMasterWebsiteActive && isSellerActive);

        if (!isOfferActive) {
            unavailableItemsCount += 1;
            return {
                itemId: item._id,
                listingId: listing?._id || null,
                isAvailable: false,
                unavailableReason: !isMasterWebsiteActive
                    ? 'This website is no longer active in the marketplace'
                    : 'Selected seller offer is no longer available',
                website: site
                    ? {
                          _id: site._id,
                          domain: site.domain,
                          slug: site.slug
                      }
                    : null,
                seller: seller
                    ? {
                          _id: seller._id,
                          name: seller.name,
                          companyName: seller.companyName || null,
                          slug: seller.slug || null
                      }
                    : null,
                quantity: item.quantity,
                unitPrice: 0,
                itemTotal: 0
            };
        }

        // Commercial terms come from the specific seller's offer (listing if present, else master website)
        const offerSource = listing || site;
        const unitPrice = Number(offerSource.price || 0);
        const itemTotal = Number((unitPrice * item.quantity).toFixed(2));

        subtotal = Number((subtotal + itemTotal).toFixed(2));
        totalQuantity += item.quantity;

        return {
            itemId: item._id,
            listingId: listing ? listing._id : null,
            isAvailable: true,
            website: {
                _id: site._id,
                domain: site.domain,
                slug: site.slug,
                categories: site.categories || [],
                country: site.country,
                otherCountries: site.otherCountries || [],
                languages: site.languages || [],
                turnaroundDays: offerSource.turnaroundDays,
                maxLinksAllowed: offerSource.maxLinksAllowed ?? 2,
                linkType: offerSource.linkType,
                contentWritingPrice: offerSource.contentWritingPrice ?? 0,
                linkInsertionPrice: offerSource.linkInsertionPrice ?? null,
                mozDA: site.mozDA,
                ahrefsDR: site.ahrefsDR,
                semrushAS: site.semrushAS,
                price: unitPrice
            },
            seller: {
                _id: seller._id,
                name: seller.name,
                companyName: seller.companyName || null,
                slug: seller.slug || null,
                avatar: seller.avatar || null,
                responseTime: seller.responseTime || 'Within 24 hours'
            },
            quantity: item.quantity,
            unitPrice,
            itemTotal
        };
    });

    return {
        cartId: cart._id,
        items: formattedItems,
        summary: {
            totalItems: formattedItems.length,
            totalQuantity,
            subtotal,
            unavailableItemsCount
        }
    };
};

// 1. Add Specific Seller Offer (Master Website OR Competing WebsiteListing) to Cart
const addItemToCart = async (buyerId, { websiteId, listingId = null, quantity = 1 }) => {
    const website = await Website.findOne({
        _id: websiteId,
        status: 'ACTIVE',
        isVerified: true
    }).lean();

    if (!website) {
        throw ApiError(404, 'Website not found or not available in marketplace');
    }

    let targetSellerId = website.sellerId;
    let normalizedListingId = null;

    if (listingId) {
        const listing = await WebsiteListing.findOne({
            _id: listingId,
            websiteId: website._id,
            status: 'ACTIVE',
            isVerified: true
        }).lean();

        if (!listing) {
            throw ApiError(404, 'Selected seller offer not found or not available');
        }

        targetSellerId = listing.sellerId;
        normalizedListingId = listing._id;
    }

    if (String(targetSellerId) === String(buyerId)) {
        throw ApiError(400, 'You cannot add your own listed website offer to the cart');
    }

    let cart = await Cart.findOne({ buyerId });
    if (!cart) {
        await Cart.create({
            buyerId,
            items: [
                {
                    websiteId: website._id,
                    listingId: normalizedListingId,
                    sellerId: targetSellerId,
                    quantity
                }
            ]
        });
        return formatCartResponse(buyerId);
    }

    // Match by BOTH websiteId AND listingId so different sellers for the same website remain distinct items
    const existingIndex = cart.items.findIndex(
        (item) =>
            String(item.websiteId) === String(website._id) &&
            String(item.listingId || '') === String(normalizedListingId || '')
    );

    if (existingIndex > -1) {
        const newQty = cart.items[existingIndex].quantity + quantity;
        if (newQty > 10) {
            throw ApiError(400, 'Maximum 10 guest posts allowed per seller offer in cart');
        }
        cart.items[existingIndex].quantity = newQty;
        cart.items[existingIndex].sellerId = targetSellerId;
    } else {
        cart.items.push({
            websiteId: website._id,
            listingId: normalizedListingId,
            sellerId: targetSellerId,
            quantity
        });
    }

    await cart.save();
    return formatCartResponse(buyerId);
};

// 2. Get Buyer Cart
const getBuyerCart = async (buyerId) => {
    return formatCartResponse(buyerId);
};

// 3. Update Quantity (+ / -)
const updateCartItem = async (buyerId, itemId, { quantity }) => {
    const cart = await Cart.findOne({ buyerId });
    if (!cart) throw ApiError(404, 'Cart not found');

    const item = cart.items.id(itemId);
    if (!item) throw ApiError(404, 'Cart item not found');

    item.quantity = quantity;
    await cart.save();
    return formatCartResponse(buyerId);
};

// 4. Remove Single Item
const removeCartItem = async (buyerId, itemId) => {
    const cart = await Cart.findOne({ buyerId });
    if (!cart) throw ApiError(404, 'Cart not found');

    const item = cart.items.id(itemId);
    if (!item) throw ApiError(404, 'Cart item not found');

    item.deleteOne();
    await cart.save();
    return formatCartResponse(buyerId);
};

// 5. Clear Entire Cart
const clearBuyerCart = async (buyerId) => {
    await Cart.findOneAndUpdate({ buyerId }, { $set: { items: [] } }, { new: true });
    return formatCartResponse(buyerId);
};

module.exports = {
    addItemToCart,
    getBuyerCart,
    updateCartItem,
    removeCartItem,
    clearBuyerCart
};