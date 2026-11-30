import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import imageUrl from '../../services/imageUrl';
import { getData } from '../../services/FetchDjangoApiServices';
import './BudgetBazaarComponent.css';

function DealImage({ sources, label }) {
    const [index, setIndex] = useState(0);
    return <img src={sources[index]} alt={label} className="bbz-img"
        loading="lazy" decoding="async"
        onError={() => setIndex(current => Math.min(current + 1, sources.length - 1))} />;
}

/**
 * BudgetBazaarComponent
 * Renders value-led deals curated by admin with doorstep trials and honest catalog pricing.
 */
const DISTINCT_KEYWORD_FALLBACKS = [
    { regex: /karwa|karwachouth|kurti|kurta|anarkali|ethnic/i, icon: 'static/Kurti.png' },
    { regex: /wedding|shaadi|bridal|festive/i, icon: 'static/d66cf6a4-83af-4822-9808-5a13356df2c2.png' },
    { regex: /party|cocktail|western|bodycon/i, icon: 'static/western_dress.png' },
    { regex: /oversized|tee|t-shirt/i, icon: 'static/oversized.png' },
    { regex: /jeans|denim|baggy/i, icon: 'static/baggy_q1QqnWE.png' },
    { regex: /top|crop/i, icon: 'static/top.png' },
    { regex: /shoe|sneaker/i, icon: 'static/shoes.png' },
    { regex: /short|lounge/i, icon: 'static/shorts.png' },
    { regex: /shirt/i, icon: 'static/103.webp' },
    { regex: /boot/i, icon: 'static/Boots.png' },
];

const DIVERSE_FALLBACK_POOL = [
    'static/Kurti.png',
    'static/western_dress.png',
    'static/d66cf6a4-83af-4822-9808-5a13356df2c2.png',
    'static/top.png',
    'static/baggy_q1QqnWE.png',
    'static/oversized.png',
    'static/shoes.png',
    'static/103.webp',
    'static/Boots.png',
];

export default function BudgetBazaarComponent({ subcategories = [], products = [], initialDeals = null, onItemClick }) {
    const navigate = useNavigate();
    const [adminDeals, setAdminDeals] = useState(() => Array.isArray(initialDeals) ? initialDeals : []);

    useEffect(() => {
        if (Array.isArray(initialDeals)) {
            setAdminDeals(initialDeals);
            return undefined;
        }
        let isMounted = true;
        const fetchDeals = async () => {
            const res = await getData('user_budget_bazaar_list');
            if (res && res.status && Array.isArray(res.data) && res.data.length > 0 && isMounted) {
                setAdminDeals(res.data);
            }
        };
        fetchDeals();
        return () => { isMounted = false; };
    }, [initialDeals]);

    // Fallback static items if backend hasn't returned deals yet
    const fallbackItems = [
        { key: 'oversized', label: 'Oversized T-Shirts', tierColor: 'blue', priceTag: 'Under ₹499', defaultIcon: 'static/oversized.png', maxPrice: 499 },
        { key: 'jeans', label: 'Jeans & Denim', tierColor: 'purple', priceTag: 'Under ₹999', defaultIcon: 'static/baggy_q1QqnWE.png', maxPrice: 999 },
        { key: 'kurti', label: 'Cotton Kurta Sets', tierColor: 'orange', priceTag: 'Under ₹599', defaultIcon: 'static/Kurti.png', maxPrice: 599 },
        { key: 'top', label: 'Casual Tops', tierColor: 'blue', priceTag: 'Under ₹399', defaultIcon: 'static/top.png', maxPrice: 399 },
        { key: 'dress', label: 'Co-ords & Dresses', tierColor: 'purple', priceTag: 'Under ₹799', defaultIcon: 'static/western_dress.png', maxPrice: 799 },
        { key: 'shoes', label: 'Sneakers & Shoes', tierColor: 'orange', priceTag: 'Under ₹899', defaultIcon: 'static/shoes.png', maxPrice: 899 },
        { key: 'shorts', label: 'Shorts & Loungewear', tierColor: 'blue', priceTag: 'Under ₹349', defaultIcon: 'static/shorts.png', maxPrice: 349 },
        { key: 'shirt', label: 'Casual Shirts', tierColor: 'purple', priceTag: 'Under ₹699', defaultIcon: 'static/103.webp', maxPrice: 699 },
        { key: 'boot', label: 'Boots & Formal', tierColor: 'orange', priceTag: 'Under ₹1199', defaultIcon: 'static/Boots.png', maxPrice: 1199 },
    ];

    const findSubcategory = (nameKey) => {
        if (!Array.isArray(subcategories) || subcategories.length === 0) return null;
        return subcategories.find((item) =>
            item.subcategoryname && item.subcategoryname.toLowerCase().includes(nameKey.toLowerCase())
        );
    };

    const handleDealClick = (deal) => {
        if (onItemClick) {
            onItemClick(deal);
            return;
        }

        // Direct navigation fallback
        navigate('/productpage', {
            state: {
                pageView: 'BudgetBazaarComponent',
                dealId: deal.id,
                products: {
                    id: deal.subcategoryid,
                    maincategoryid: deal.maincategoryid,
                    subcategoryname: deal.title
                },
                dealTitle: deal.title,
                maxPrice: deal.max_price
            }
        });
    };

    const displayItems = adminDeals.length > 0 ? adminDeals : fallbackItems;
    const seenPrimaryImages = new Set();

    return (
        <div className="bbz-container">
            {/* Header */}
            <div className="bbz-header">
                <div className="bbz-header-left">
                    <span className="bbz-tag">⚡ Value Deals</span>
                    <h2 className="bbz-title">Budget Bazaar</h2>
                    <p className="bbz-subtitle">Curated value picks with doorstep trials and honest catalog pricing</p>
                </div>
            </div>

            {/* Responsive Tier Grid */}
            <div className={`bbz-grid ${displayItems.length <= 4 ? 'bbz-grid-4' : ''}`}>
                {displayItems.map((item, idx) => {
                    const isDynamic = Boolean(adminDeals.length > 0);
                    let iconPath = '';
                    let displayLabel = '';
                    let priceTag = '';
                    let tierColor = 'blue';

                    if (isDynamic) {
                        displayLabel = item.title || 'Special Deal';
                        priceTag = item.price_tag;
                        tierColor = item.tier_color || 'blue';
                    } else {
                        const matchedSub = findSubcategory(item.key);
                        displayLabel = matchedSub?.subcategoryname || item.label;
                        priceTag = item.priceTag;
                        tierColor = item.tierColor || 'blue';
                    }

                    const category = subcategories.find(sub => Number(sub.id) === Number(item.subcategoryid));
                    const categoryIcon = category?.icon || item.subcategory_icon || item.maincategory_icon;

                    const titleText = (item.title || displayLabel || '').toLowerCase();
                    const keywordMatch = DISTINCT_KEYWORD_FALLBACKS.find(entry => entry.regex.test(titleText));
                    const matchedFallback = fallbackItems.find(f =>
                        (titleText && f.label && (f.label.toLowerCase().includes(titleText) || titleText.includes(f.label.toLowerCase()))) ||
                        (titleText && f.key && titleText.includes(f.key.toLowerCase()))
                    );

                    let distinctDealIcon = keywordMatch?.icon || matchedFallback?.defaultIcon;

                    if (isDynamic) {
                        if (item.icon && !seenPrimaryImages.has(item.icon)) {
                            iconPath = item.icon;
                        } else if (distinctDealIcon && !seenPrimaryImages.has(distinctDealIcon)) {
                            iconPath = distinctDealIcon;
                        } else {
                            // Find an unused icon from the diverse pool to prevent identical cards
                            const unused = DIVERSE_FALLBACK_POOL.find(img => !seenPrimaryImages.has(img));
                            iconPath = unused || item.icon || distinctDealIcon || 'static/oversized.png';
                        }
                    } else {
                        const matchedSub = findSubcategory(item.key);
                        iconPath = matchedSub?.icon || distinctDealIcon || item.defaultIcon;
                    }

                    if (iconPath) {
                        seenPrimaryImages.add(iconPath);
                    }

                    const sources = [...new Set([
                        imageUrl(iconPath),
                        imageUrl(categoryIcon),
                        imageUrl(distinctDealIcon),
                        '/images/product-placeholder.svg',
                    ].filter(Boolean))];

                    return (
                        <div
                            key={item.id || idx}
                            className="bbz-card"
                            onClick={() => handleDealClick(item)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                    handleDealClick(item);
                                }
                            }}
                        >
                            <div className="bbz-img-wrapper">
                                <DealImage key={sources.join('|')} sources={sources} label={displayLabel} />
                            </div>

                            <div className={`bbz-pill bbz-pill-${tierColor}`}>
                                {priceTag || 'Value Deal'}
                            </div>

                            <span className="bbz-label" title={displayLabel}>
                                {displayLabel}
                            </span>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
