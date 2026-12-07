import { prefetchProduct, useProductPrefetch } from '../../services/productPrefetch';
import useWishlist from '../../services/useWishlist';
import DynamicCardImage from './DynamicCardImage';
import './ProductByCategory.css';
import { Link, useNavigate } from 'react-router-dom';

const SIZE_ORDER = { xxs: 1, xs: 2, s: 3, m: 4, l: 5, xl: 6, xxl: 7, '2xl': 7, xxxl: 8, '3xl': 8, 'free size': 9 };
const sortSizes = (list = []) => [...list].sort((a, b) => {
    const ka = SIZE_ORDER[String(a || '').trim().toLowerCase()];
    const kb = SIZE_ORDER[String(b || '').trim().toLowerCase()];
    if (ka && kb) return ka - kb;
    if (ka) return -1;
    if (kb) return 1;
    return String(a).localeCompare(String(b));
});

export function ProductCard({ item, productIndex = 0, onNavigate, isWishlisted, onToggleWishlist }) {
    const isUnavailable = item.is_available === false || item.variants_count === 0;
    const hasDiscount = item.min_offerprice > 0 && item.min_price > item.min_offerprice;
    const discountPercent = hasDiscount
        ? Math.round(((item.min_price - item.min_offerprice) / item.min_price) * 100)
        : 0;
    const orderedSizes = sortSizes(item.available_sizes || []);

    return (
        <article
            onClick={() => onNavigate(item)}
            className="pbc-product-card"
            data-prefetch-product={item.id}
            onMouseEnter={() => prefetchProduct(item)}
            onFocus={() => prefetchProduct(item)}
            onTouchStart={() => prefetchProduct(item)}
            style={{ opacity: isUnavailable ? 0.8 : 1 }}
        >
            {/* Fixed Aspect-Ratio Image Container */}
            <div className="pbc-image-wrapper">
                {isUnavailable ? (
                    <span className="pbc-badge pbc-badge-unavailable">
                        Unavailable
                    </span>
                ) : (
                    <span className="pbc-badge pbc-badge-try">
                        ⚡ Try & Buy
                    </span>
                )}

                {hasDiscount && (
                    <span className="pbc-badge-discount">
                        {discountPercent}% OFF
                    </span>
                )}

                <button
                    type="button"
                    className={`pbc-wishlist-btn${isWishlisted ? ' is-active' : ''}`}
                    aria-label={isWishlisted ? 'Remove from wishlist' : 'Save to wishlist'}
                    aria-pressed={isWishlisted}
                    onClick={(e) => {
                        e.stopPropagation();
                        onToggleWishlist(item);
                    }}
                >
                    {isWishlisted ? '♥' : '♡'}
                </button>

                <DynamicCardImage
                    item={item}
                    productIndex={productIndex}
                    primarySrc={item.icon}
                    eager={productIndex < 4}
                    priority={productIndex < 2}
                    alt={item.productname || 'Doordrape Product'}
                    className="pbc-product-image"
                />
            </div>

            {/* Card Content with Clear Typography Hierarchy */}
            <div className="pbc-card-body">
                <div className="pbc-brand-label">
                    {item.brandname || (item.categoryname ? `${item.categoryname}` : 'Doordrape')}
                </div>

                <h3 className="pbc-card-title" title={item.display_title || item.productname}>
                    <Link to={`/productdetailspage?productid=${encodeURIComponent(item.id)}${item.color ? `&color=${encodeURIComponent(item.color)}` : ''}`} onClick={event => event.stopPropagation()} style={{ color: 'inherit', textDecoration: 'none' }}>{item.display_title || item.productname}</Link>
                </h3>

                {item.description && (
                    <div className="pbc-card-desc" title={item.description}>
                        {item.description}
                    </div>
                )}

                {/* Color & Sizes Row */}
                <div className="pbc-meta-row">
                    {item.color ? (
                        <div className="pbc-color-tag">
                            <span
                                className="pbc-color-dot"
                                style={{ backgroundColor: item.color.toLowerCase() }}
                            />
                            <span>{item.color}</span>
                        </div>
                    ) : <span />}

                    {orderedSizes.length > 0 && (
                        <div className="pbc-sizes-list">
                            {orderedSizes.slice(0, 4).map((sz) => (
                                <span key={sz} className="pbc-size-chip">
                                    {sz}
                                </span>
                            ))}
                            {orderedSizes.length > 4 && (
                                <span className="pbc-size-chip">+{orderedSizes.length - 4}</span>
                            )}
                        </div>
                    )}
                </div>

                {/* Pricing Row */}
                {(item.min_offerprice > 0 || item.min_price > 0) && (
                    <div className="pbc-price-container">
                        <span className="pbc-price-current">
                            ₹{item.min_offerprice > 0 ? item.min_offerprice : item.min_price}
                        </span>
                        {hasDiscount && (
                            <span className="pbc-price-original">
                                ₹{item.min_price}
                            </span>
                        )}
                    </div>
                )}

                {/* Ratings */}
                {item.total_reviews > 0 && (
                    <div className="pbc-rating-row">
                        <span className="pbc-rating-score">
                            ★ {Number(item.avg_rating || 0).toFixed(1)}
                        </span>
                        <span className="pbc-rating-count">
                            ({item.total_reviews})
                        </span>
                    </div>
                )}

                {/* Prominent Action Button with Hover State */}
                <button
                    type="button"
                    className="pbc-card-btn"
                    onClick={(e) => {
                        e.stopPropagation();
                        onNavigate(item);
                    }}
                >
                    Select &amp; Try at Home
                </button>
            </div>
        </article>
    );
}

export default function ProductByCategory(props) {
    const navigate = useNavigate();
    const prefetchRoot = useProductPrefetch(props.data || []);
    const { isWishlisted, toggleWishlist } = useWishlist();

    const handleNextPage = (item) => {
        const queryParams = new URLSearchParams();
        if (item.id) queryParams.set('productid', item.id);
        if (item.color) queryParams.set('color', item.color);
        navigate(`/productdetailspage?${queryParams.toString()}`, {
            state: {
                productid: item.id,
                color: item.color,
                size: item.available_sizes?.[0] || '',
                previewImage: item.showcase_image || item.icon || '',
            }
        });
    };

    const items = props.data;

    if (!items || items.length === 0) {
        return (
            <div style={{ textAlign: 'center', padding: '64px 20px', color: '#64748b' }}>
                <p style={{ fontSize: '18px', fontWeight: 700, color: '#0f172a', marginBottom: '8px' }}>
                    No products found in this collection.
                </p>
                <p style={{ fontSize: '14px', maxWidth: '420px', margin: '0 auto' }}>
                    Please check back soon or explore other curated categories on Doordrape.
                </p>
            </div>
        );
    }

    return (
        <div className="pbc-product-grid" ref={prefetchRoot}>
            {items.map((item, index) => (
                <ProductCard
                    key={item.listing_id || index}
                    item={item}
                    productIndex={index}
                    onNavigate={handleNextPage}
                    isWishlisted={isWishlisted(item)}
                    onToggleWishlist={toggleWishlist}
                />
            ))}
        </div>
    );
}