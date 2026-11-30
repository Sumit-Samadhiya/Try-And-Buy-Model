import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { responsiveImage } from '../../services/imageUrl';
import { getData } from '../../services/FetchDjangoApiServices';
import './BudgetBazaarComponent.css';

function DealImage({ sources, label }) {
    const [index, setIndex] = useState(0);
    return (
        <img
            width={400}
            height={420}
            src={sources[index]}
            alt={label}
            className="bbz-img"
            loading="lazy"
            decoding="async"
            onError={() => setIndex(current => Math.min(current + 1, sources.length - 1))}
        />
    );
}

/**
 * BudgetBazaarComponent
 * Renders admin-curated value deals on the homepage with crisp dynamic images and placeholder fallback.
 */
export default function BudgetBazaarComponent({ subcategories = [], initialDeals = null, onItemClick }) {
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

    const handleDealClick = (deal) => {
        if (onItemClick) {
            onItemClick(deal);
            return;
        }
        navigate('/productpage', {
            state: {
                pageView: 'BudgetBazaarComponent',
                dealId: deal.id,
                products: {
                    id: deal.subcategoryid,
                    maincategoryid: deal.maincategoryid,
                    subcategoryname: deal.title,
                },
                dealTitle: deal.title,
                maxPrice: deal.max_price,
            },
        });
    };

    if (!adminDeals || adminDeals.length === 0) return null;

    return (
        <div className="bbz-container">
            <div className="bbz-header">
                <div className="bbz-header-left">
                    <span className="bbz-tag">⚡ Value Deals</span>
                    <h2 className="bbz-title">Budget Bazaar</h2>
                    <p className="bbz-subtitle">Curated value picks with doorstep trials and honest catalog pricing</p>
                </div>
            </div>

            <div className={`bbz-grid ${adminDeals.length <= 4 ? 'bbz-grid-4' : ''}`}>
                {adminDeals.map((item, idx) => {
                    const displayLabel = item.title || 'Special Deal';
                    const priceTag = item.price_tag || 'Value Deal';
                    const tierColor = item.tier_color || 'blue';
                    const category = subcategories.find(sub => Number(sub.id) === Number(item.subcategoryid));
                    const categoryIcon = category?.icon || item.subcategory_icon || item.maincategory_icon;

                    const primarySrc = item.icon ? responsiveImage(item.icon, '(max-width: 600px) 45vw, 22vw').src : null;
                    const fallbackCatSrc = categoryIcon ? responsiveImage(categoryIcon, '(max-width: 600px) 45vw, 22vw').src : null;

                    const sources = [...new Set([
                        primarySrc,
                        fallbackCatSrc,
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
                                    e.preventDefault();
                                    handleDealClick(item);
                                }
                            }}
                        >
                            <div className="bbz-img-wrapper">
                                <DealImage key={sources.join('|')} sources={sources} label={displayLabel} />
                            </div>

                            <div className={`bbz-pill bbz-pill-${tierColor}`}>
                                {priceTag}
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
