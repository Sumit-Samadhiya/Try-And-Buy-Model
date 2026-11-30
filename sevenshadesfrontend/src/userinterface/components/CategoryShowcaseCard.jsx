import { prefetchProduct, useProductPrefetch } from '../../services/productPrefetch';
import { responsiveImage } from '../../services/imageUrl';
import './CategoryShowcaseCard.css';

export default function CategoryShowcaseCard({
    title = 'Shop Collection',
    items = [],
    onViewAll,
    onItemClick,
    maxItems = 4,
}) {
    const prefetchRoot = useProductPrefetch(items);
    if (!items || items.length === 0) return null;

    const displayItems = items.slice(0, maxItems);

    const getCardDetails = (item) => {
        const hasDiscount = item.min_offerprice > 0 && item.min_price > item.min_offerprice;
        const discountPercent = hasDiscount
            ? Math.round(((item.min_price - item.min_offerprice) / item.min_price) * 100)
            : 0;
        const effectivePrice = hasDiscount ? item.min_offerprice : item.min_price;
        const badgeText = item.custom_badge || (discountPercent > 0 ? `${discountPercent}% OFF` : '');
        const subtext = [item.color, item.brandname].filter(Boolean).join(' • ') || 'Doorstep Try & Buy';
        const maintext = item.custom_title || item.productname || item.display_title || 'Trending Style';
        return { badgeText, subtext, maintext, effectivePrice, hasDiscount, discountPercent };
    };

    return (
        <div className="csc-container">
            {/* Header: Title on Left, Circular Arrow Button on Right */}
            <div className="csc-header">
                <h2 className="csc-title">{title}</h2>
                <button
                    type="button"
                    className="csc-view-all-btn"
                    onClick={onViewAll}
                    aria-label={`View all in ${title}`}
                >
                    <span>View All</span>
                    <span className="csc-view-all-arrow" aria-hidden="true">&rarr;</span>
                </button>
            </div>

            {/* Grid of Products (4 in row on desktop, 2x2 on mobile) */}
            <div className="csc-grid" ref={prefetchRoot}>
                {displayItems.map((item, index) => {
                    const { badgeText, subtext, maintext, effectivePrice, hasDiscount, discountPercent } = getCardDetails(item);
                    const coverSrc = item.showcase_image || item.icon;
                    return (
                        <div
                            key={item.listing_id || item.id || index}
                            className="csc-item"
                            data-prefetch-product={item.id}
                            onMouseEnter={() => prefetchProduct(item)}
                            onFocus={() => prefetchProduct(item)}
                            onTouchStart={() => prefetchProduct(item)}
                            onKeyDown={event => { if (event.key === 'Enter') onItemClick?.(item); }}
                            onClick={() => onItemClick && onItemClick(item)}
                            role="button"
                            tabIndex={0}
                        >
                            <div className="csc-img-wrapper">
                                <img width={480} height={600}
                                    {...responsiveImage(coverSrc)} decoding="async"
                                    alt={maintext ? `${maintext} - Doorstep Try & Buy` : 'Fashion item - Doordrape'}
                                    className="csc-img"
                                    loading="lazy"
                                />
                                {badgeText && <span className="csc-badge-pill">{badgeText}</span>}
                            </div>
                            <div className="csc-item-info">
                                <div className="csc-subtext" title={subtext}>{subtext}</div>
                                <div className="csc-maintext" title={maintext}>{maintext}</div>
                                {effectivePrice > 0 && (
                                    <div className="csc-price-row">
                                        <span className="csc-price-now">₹{effectivePrice}</span>
                                        {hasDiscount && (
                                            <>
                                                <span className="csc-price-mrp">₹{item.min_price}</span>
                                                <span className="csc-price-off">{discountPercent}% off</span>
                                            </>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
