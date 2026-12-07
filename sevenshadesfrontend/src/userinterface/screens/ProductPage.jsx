import { collectionUrl, collectionFromSearch } from '../../services/collectionUrl';
import { catalogData } from "../../services/FetchDjangoApiServices";
import { queryClient } from "../../services/queryClient";
import useWishlist from '../../services/useWishlist';
import Header from "../components/Header";
import CatalogSkeleton from "../components/CatalogSkeleton";
import ProductByCategory from "../components/ProductByCategory";
import Footer from "../components/Footer";
import React, { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

const SIZE_SORT_ORDER = { xxs: 1, xs: 2, s: 3, m: 4, l: 5, xl: 6, xxl: 7, '2xl': 7, xxxl: 8, '3xl': 8, 'free size': 9 };
const compareSizes = (a, b) => {
    const ka = SIZE_SORT_ORDER[String(a || '').trim().toLowerCase()];
    const kb = SIZE_SORT_ORDER[String(b || '').trim().toLowerCase()];
    if (ka && kb) return ka - kb;
    if (ka) return -1;
    if (kb) return 1;
    return String(a).localeCompare(String(b));
};

const effectivePriceOf = (item) => {
    const offer = Number(item?.min_offerprice || item?.offerprice || 0);
    const regular = Number(item?.min_price || item?.price || 0);
    return offer > 0 && (regular === 0 || offer <= regular) ? offer : regular;
};

const discountPercentOf = (item) => {
    const offer = Number(item?.min_offerprice || item?.offerprice || 0);
    const regular = Number(item?.min_price || item?.price || 0);
    if (offer > 0 && regular > offer) {
        return Math.round(((regular - offer) / regular) * 100);
    }
    return 0;
};

export default function ProductPage(props) {
    const location = useLocation();
    const navigate = useNavigate();
    const selection = React.useMemo(() => collectionFromSearch(location.search) || location.state || {}, [location.search, location.state]);
    const products = selection.products;
    const pageView = selection.pageView;
    const maxPrice = selection.maxPrice;
    const dealTitle = selection.dealTitle;

    const initialCacheUrl = React.useMemo(() => {
        if (!selection.searchQuery && (!pageView || ['MainCategoryComponent', 'SubCategoryComponent', 'BrandComponent'].includes(pageView))) {
            const params = new URLSearchParams({ page: '1', page_size: '12' });
            const field = { MainCategoryComponent: 'maincategoryid', SubCategoryComponent: 'subcategoryid', BrandComponent: 'brandid' }[pageView];
            if (field && products?.id) params.set(field, products.id);
            return `user_product_list?${params}`;
        }
        return null;
    }, [selection.searchQuery, pageView, products]);

    const cachedFirstPage = initialCacheUrl ? queryClient?.getQueryData?.(['catalog', initialCacheUrl, null]) : null;
    const [productList, setProductList] = useState(() => (cachedFirstPage?.status && Array.isArray(cachedFirstPage.data) ? cachedFirstPage.data : []));
    const [loading, setLoading] = useState(() => !(cachedFirstPage?.status && Array.isArray(cachedFirstPage.data)));
    const [error, setError] = useState('');
    const [nextPage, setNextPage] = useState(() => cachedFirstPage?.next_page || null);
    const [loadingMore, setLoadingMore] = useState(false);
    const [sortBy, setSortBy] = useState('relevance');
    const [selectedGender, setSelectedGender] = useState('');
    const [inStockOnly, setInStockOnly] = useState(false);
    const [maxPriceCap, setMaxPriceCap] = useState(null);
    const [selectedSize, setSelectedSize] = useState('');
    const [selectedBrand, setSelectedBrand] = useState('');
    const [savedOnly, setSavedOnly] = useState(false);
    const [showTopBtn, setShowTopBtn] = useState(false);
    const [showMobileFilters, setShowMobileFilters] = useState(false);
    const [isCompactViewport, setIsCompactViewport] = useState(() => typeof window !== 'undefined' && window.innerWidth <= 768);
    const { isWishlisted, wishlist } = useWishlist();
    useEffect(() => {
        const onResize = () => setIsCompactViewport(window.innerWidth <= 768);
        window.addEventListener('resize', onResize, { passive: true });
        return () => window.removeEventListener('resize', onResize);
    }, []);
    const requestVersion = useRef(0);
    useEffect(() => {
        if (!location.search && location.state?.pageView) navigate(collectionUrl(location.state), { replace: true });
    }, [location.search, location.state, navigate]);

    const getTitle = () => {
        if (dealTitle) return dealTitle;
        if (!products) return "Collections";
        return (
            products.subcategoryname ||
            products.maincategoryname ||
            products.brandname ||
            "Curated Collection"
        );
    };

    const setPageView = useCallback(async (page = 1) => {
        const version = ++requestVersion.current;
        const append = typeof page === 'number' && page > 1;
        if (!append) page = 1;


        if (append) setLoadingMore(true);
        else {
            const cacheHit = initialCacheUrl ? queryClient?.getQueryData?.(['catalog', initialCacheUrl, null]) : null;
            if (!cacheHit?.status) setLoading(true);
            setNextPage(cacheHit?.next_page || null);
        }
        setError('');
        try {
        const checked = result => { if (!result?.status) throw new Error(result?.message || 'Unable to load products.'); return result; };
        const postData = async (...args) => checked(await catalogData(...args));
        const getData = async (...args) => checked(await catalogData(...args));

        if (!selection.searchQuery && (!pageView || ['MainCategoryComponent', 'SubCategoryComponent', 'BrandComponent'].includes(pageView))) {
            const params = new URLSearchParams({ page: String(page), page_size: '12' });
            const field = { MainCategoryComponent: 'maincategoryid', SubCategoryComponent: 'subcategoryid', BrandComponent: 'brandid' }[pageView];
            let targetMainCatId = field === 'maincategoryid' ? products?.id : undefined;
            const requestedGender = selection.gender || (!products?.id && pageView === 'MainCategoryComponent' ? dealTitle : '');
            if (pageView === 'MainCategoryComponent' && !targetMainCatId && requestedGender) {
                const catsRes = await catalogData('user_maincategory_list');
                const matchedCat = (catsRes?.data || []).find(
                    (c) => String(c.maincategoryname || '').trim().toLowerCase() === String(requestedGender).trim().toLowerCase()
                );
                if (matchedCat?.id) targetMainCatId = matchedCat.id;
            }
            if (field && (targetMainCatId || products?.id)) params.set(field, targetMainCatId || products.id);
            const result = await getData(`user_product_list?${params}`);
            if (version !== requestVersion.current) return;
            let nextRows = result.data || [];
            if (requestedGender && !targetMainCatId) {
                const needle = String(requestedGender).trim().toLowerCase();
                nextRows = nextRows.filter((item) => {
                    const catName = String(item?.maincategoryid?.maincategoryname || item?.maincategoryname || '').trim().toLowerCase();
                    if (catName) return catName === needle;
                    const pName = String(item?.productname || '').toLowerCase();
                    if (needle === 'men') return /\bmen'?s?\b/i.test(pName) && !/\bwomen/i.test(pName);
                    if (needle === 'women') return /\bwomen'?s?\b/i.test(pName);
                    return true;
                });
            }
            setProductList(old => append ? [...old, ...nextRows] : nextRows);
            setNextPage(result.next_page || null);
        } else if (!pageView || !products) {
            const result = await getData('user_product_list');
            setProductList(result.data || []);
        } else if (pageView === "MainCategoryComponent") {
            const result = await postData('user_products_maincategory', { maincategoryid: products.id });
            setProductList(result?.data || []);
        } else if (pageView === "SubCategoryComponent") {
            const resultSub = await postData('user_products_maincategory', { maincategoryid: products.maincategoryid });
            const subFiltered = (resultSub?.data || []).filter((item) => item?.subcategoryid?.id === products.id);
            setProductList(subFiltered);
        } else if (pageView === "BrandComponent") {
            const result = await getData('user_product_list');
            const allProducts = result.data || [];
            const brandFiltered = allProducts.filter((item) => item?.brandid?.id === products.id);
            setProductList(brandFiltered);
        } else if (pageView === "BudgetBazaarComponent") {
            const dealId = selection.dealId || location.state?.dealId;
            if (dealId) {
                const res = await catalogData(`user_budget_bazaar_products?deal_id=${dealId}`);
                setProductList(res?.data || []);
            } else {
                let items = [];
                if (products?.maincategoryid) {
                    const res = await catalogData('user_products_maincategory', { maincategoryid: products.maincategoryid });
                    items = res?.data || [];
                } else {
                    const result = await catalogData('user_product_list');
                    items = result.data || [];
                }
                if (products?.id) {
                    items = items.filter((item) => Number(item?.subcategoryid?.id) === Number(products.id));
                }
                if (maxPrice && Number(maxPrice) > 0) {
                    items = items.filter((item) => {
                        const price = Number(item.min_offerprice > 0 ? item.min_offerprice : item.min_price || item.offerprice || item.price);
                        return price > 0 && price <= Number(maxPrice);
                    });
                }
                setProductList(items);
            }
        } else if (pageView === "SearchComponent" || selection.searchQuery) {
            const q = selection.searchQuery || '';
            const res = await catalogData('user_search_products', { q });
            const items = (res?.data || []).filter((item) => item.type === 'product');
            setProductList(items);
        } else {
            throw new Error('This collection link is invalid. Please choose a collection from the shop.');
        }

        } catch (failure) { if (version === requestVersion.current) { setError(failure.message); if (!append) setProductList([]); } }
        finally { if (version === requestVersion.current) { setLoading(false); setLoadingMore(false); } }
    }, [pageView, products, maxPrice, selection.searchQuery, selection.dealId, selection.gender, dealTitle, location.state]);

    useEffect(() => {
        setSortBy('relevance');
        setSelectedGender('');
        setInStockOnly(false);
        setMaxPriceCap(null);
        setSelectedSize('');
        setSelectedBrand('');
        setSavedOnly(false);
        setPageView();
        return () => { requestVersion.current += 1; };
    }, [setPageView]);

    useEffect(() => {
        const onScroll = () => setShowTopBtn(window.scrollY > 520);
        window.addEventListener('scroll', onScroll, { passive: true });
        return () => window.removeEventListener('scroll', onScroll);
    }, []);

    const availableSizes = useMemo(() => {
        const sizes = new Set();
        productList.forEach((item) => {
            (item?.available_sizes || []).forEach((s) => {
                if (s) sizes.add(String(s));
            });
        });
        return Array.from(sizes).sort(compareSizes).slice(0, 8);
    }, [productList]);

    const availableBrands = useMemo(() => {
        const brands = new Set();
        productList.forEach((item) => {
            const name = item?.brandname || item?.brandid?.brandname;
            if (name) brands.add(String(name));
        });
        return Array.from(brands).sort();
    }, [productList]);

    const visibleProducts = useMemo(() => {
        const hasActiveFilter = selectedGender || inStockOnly || maxPriceCap !== null || selectedSize || selectedBrand || savedOnly;
        const base = hasActiveFilter
            ? productList.filter((item) => {
                if (selectedGender) {
                    const catName = String(item?.maincategoryid?.maincategoryname || item?.maincategoryname || '').trim().toLowerCase();
                    const needle = selectedGender.toLowerCase();
                    if (catName) {
                        if (catName !== needle) return false;
                    } else {
                        const pName = String(item?.productname || '').toLowerCase();
                        if (needle === 'men' && (!/\bmen'?s?\b/i.test(pName) || /\bwomen/i.test(pName))) return false;
                        if (needle === 'women' && !/\bwomen'?s?\b/i.test(pName)) return false;
                    }
                }
                if (inStockOnly && (item.is_available === false || item.variants_count === 0)) return false;
                if (maxPriceCap !== null) {
                    const price = effectivePriceOf(item);
                    if (!price || price > maxPriceCap) return false;
                }
                if (selectedSize && !(item.available_sizes || []).some((s) => String(s).toLowerCase() === selectedSize.toLowerCase())) {
                    return false;
                }
                if (selectedBrand) {
                    const b = item.brandname || item.brandid?.brandname || '';
                    if (b !== selectedBrand) return false;
                }
                if (savedOnly && !isWishlisted(item)) return false;
                return true;
            })
            : productList;

        if (sortBy === 'relevance') return base;
        return [...base].sort((a, b) => {
            if (sortBy === 'price_asc') return effectivePriceOf(a) - effectivePriceOf(b);
            if (sortBy === 'price_desc') return effectivePriceOf(b) - effectivePriceOf(a);
            if (sortBy === 'discount') return discountPercentOf(b) - discountPercentOf(a);
            if (sortBy === 'rating') return Number(b.avg_rating || 0) - Number(a.avg_rating || 0);
            return 0;
        });
    }, [productList, sortBy, selectedGender, inStockOnly, maxPriceCap, selectedSize, selectedBrand, savedOnly, isWishlisted]);

    const hasFilters = sortBy !== 'relevance' || Boolean(selectedGender) || inStockOnly || maxPriceCap !== null || selectedSize || selectedBrand || savedOnly;
    const clearFilters = () => {
        setSortBy('relevance');
        setSelectedGender('');
        setInStockOnly(false);
        setMaxPriceCap(null);
        setSelectedSize('');
        setSelectedBrand('');
        setSavedOnly(false);
    };

    return (
        <div style={{ backgroundColor: '#f8fafc', minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
            <Header />

            {/* Collection Header Bar */}
            <div style={{
                backgroundColor: '#ffffff',
                borderBottom: '1px solid #e2e8f0',
                padding: '20px 16px',
            }}>
                <div style={{
                    maxWidth: 1360,
                    margin: '0 auto',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#64748b' }}>
                        <Link to="/home" style={{ color: '#475569', textDecoration: 'none', fontWeight: 500 }}>Home</Link>
                        <span>/</span>
                        <span style={{ color: '#0f172a', fontWeight: 600 }}>{getTitle()}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
                        <h1 style={{ fontSize: '24px', fontWeight: 800, margin: 0, color: '#0f172a' }}>
                            {getTitle()}
                        </h1>
                        <span style={{ fontSize: '14px', color: '#64748b', fontWeight: 500 }}>
                            {loading
                                ? 'Loading items...'
                                : hasFilters && visibleProducts.length !== productList.length
                                    ? `Showing ${visibleProducts.length} of ${productList.length} styles`
                                    : `${visibleProducts.length} item${visibleProducts.length === 1 ? '' : 's'} available for Try & Buy`}
                        </span>
                    </div>
                </div>
            </div>

            {/* Flipkart / Amazon / Meesho Sticky Sort & Filter Bar */}
            {!loading && !error && productList.length > 0 && (
                <div style={{
                    backgroundColor: '#ffffff',
                    borderBottom: '1px solid #e2e8f0',
                    position: 'sticky',
                    top: 68,
                    zIndex: 20,
                    padding: '10px 16px',
                }}>
                    <div style={{
                        maxWidth: 1360,
                        margin: '0 auto',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 12, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.6, whiteSpace: 'nowrap' }}>
                                Sort:
                            </span>
                            {isCompactViewport && (
                                <button
                                    type="button"
                                    onClick={() => setShowMobileFilters((v) => !v)}
                                    aria-expanded={showMobileFilters}
                                    style={{
                                        whiteSpace: 'nowrap',
                                        padding: '6px 12px',
                                        minHeight: 36,
                                        borderRadius: 999,
                                        border: showMobileFilters || hasFilters ? '1px solid #0f172a' : '1px solid #cbd5e1',
                                        backgroundColor: showMobileFilters || hasFilters ? '#0f172a' : '#f8fafc',
                                        color: showMobileFilters || hasFilters ? '#ffffff' : '#0f172a',
                                        fontSize: 12.5,
                                        fontWeight: 700,
                                        cursor: 'pointer',
                                    }}
                                >
                                    {showMobileFilters ? 'Hide Filters' : 'Filters'}
                                </button>
                            )}
                            {[
                                { id: 'relevance', label: 'Relevance' },
                                { id: 'price_asc', label: 'Price: Low to High' },
                                { id: 'price_desc', label: 'Price: High to Low' },
                                { id: 'discount', label: 'Best Discount' },
                                { id: 'rating', label: 'Top Rated' },
                            ].map((opt) => {
                                const active = sortBy === opt.id;
                                return (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        onClick={() => setSortBy(opt.id)}
                                        style={{
                                            whiteSpace: 'nowrap',
                                            padding: '6px 12px',
                                            borderRadius: 999,
                                            border: active ? '1px solid #064e3b' : '1px solid #cbd5e1',
                                            backgroundColor: active ? '#064e3b' : '#ffffff',
                                            color: active ? '#ffffff' : '#334155',
                                            fontSize: 12.5,
                                            fontWeight: 700,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        {opt.label}
                                    </button>
                                );
                            })}
                        </div>

                        {(!isCompactViewport || showMobileFilters) && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            {!selection.gender && pageView !== 'MainCategoryComponent' && ['Men', 'Women'].map((genderOpt) => {
                                const active = selectedGender === genderOpt;
                                return (
                                    <button
                                        key={genderOpt}
                                        type="button"
                                        onClick={() => setSelectedGender(active ? '' : genderOpt)}
                                        style={{
                                            padding: '5px 11px',
                                            borderRadius: 8,
                                            border: active ? '1px solid #065f46' : '1px solid #e2e8f0',
                                            backgroundColor: active ? '#ecfdf5' : '#f8fafc',
                                            color: active ? '#065f46' : '#334155',
                                            fontSize: 12,
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        {genderOpt}
                                    </button>
                                );
                            })}
                            <button
                                type="button"
                                onClick={() => setInStockOnly((v) => !v)}
                                style={{
                                    padding: '5px 11px',
                                    borderRadius: 8,
                                    border: inStockOnly ? '1px solid #065f46' : '1px solid #e2e8f0',
                                    backgroundColor: inStockOnly ? '#ecfdf5' : '#f8fafc',
                                    color: inStockOnly ? '#065f46' : '#334155',
                                    fontSize: 12,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                }}
                            >
                                In Stock
                            </button>

                            {[499, 999].map((cap) => {
                                const active = maxPriceCap === cap;
                                return (
                                    <button
                                        key={cap}
                                        type="button"
                                        onClick={() => setMaxPriceCap(active ? null : cap)}
                                        style={{
                                            padding: '5px 11px',
                                            borderRadius: 8,
                                            border: active ? '1px solid #065f46' : '1px solid #e2e8f0',
                                            backgroundColor: active ? '#ecfdf5' : '#f8fafc',
                                            color: active ? '#065f46' : '#334155',
                                            fontSize: 12,
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        Under ₹{cap}
                                    </button>
                                );
                            })}

                            {wishlist.length > 0 && (
                                <button
                                    type="button"
                                    onClick={() => setSavedOnly((v) => !v)}
                                    style={{
                                        padding: '5px 11px',
                                        borderRadius: 8,
                                        border: savedOnly ? '1px solid #e11d48' : '1px solid #e2e8f0',
                                        backgroundColor: savedOnly ? '#fff1f2' : '#f8fafc',
                                        color: savedOnly ? '#be123c' : '#334155',
                                        fontSize: 12,
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                    }}
                                >
                                    ♥ Saved ({wishlist.length})
                                </button>
                            )}

                            {availableSizes.map((sz) => {
                                const active = selectedSize === sz;
                                return (
                                    <button
                                        key={sz}
                                        type="button"
                                        onClick={() => setSelectedSize(active ? '' : sz)}
                                        style={{
                                            padding: '5px 10px',
                                            borderRadius: 8,
                                            border: active ? '1px solid #0f172a' : '1px solid #e2e8f0',
                                            backgroundColor: active ? '#0f172a' : '#f8fafc',
                                            color: active ? '#ffffff' : '#334155',
                                            fontSize: 12,
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        Size {sz}
                                    </button>
                                );
                            })}

                            {availableBrands.length > 1 && (
                                <select
                                    aria-label="Filter by brand"
                                    value={selectedBrand}
                                    onChange={(e) => setSelectedBrand(e.target.value)}
                                    style={{
                                        padding: '5px 10px',
                                        borderRadius: 8,
                                        border: '1px solid #cbd5e1',
                                        backgroundColor: '#ffffff',
                                        color: '#0f172a',
                                        fontSize: 12,
                                        fontWeight: 600,
                                    }}
                                >
                                    <option value="">All Brands</option>
                                    {availableBrands.map((b) => (
                                        <option key={b} value={b}>{b}</option>
                                    ))}
                                </select>
                            )}

                            {hasFilters && (
                                <button
                                    type="button"
                                    onClick={clearFilters}
                                    style={{
                                        padding: '5px 11px',
                                        borderRadius: 8,
                                        border: 'none',
                                        backgroundColor: '#fee2e2',
                                        color: '#991b1b',
                                        fontSize: 12,
                                        fontWeight: 700,
                                        cursor: 'pointer',
                                    }}
                                >
                                    Clear All
                                </button>
                            )}
                        </div>
                        )}
                    </div>
                </div>
            )}

            {/* Product Grid Content */}
            <main style={{ flexGrow: 1, paddingBottom: 96 }}>
                {error ? (<div role="alert" style={{ padding: 32 }}>{error} <button onClick={() => setPageView(nextPage || 1)}>Retry</button></div>) : loading ? (
                    <CatalogSkeleton />
                ) : (
                    <ProductByCategory data={visibleProducts} />
                )}
                {!loading && nextPage && !error && <div style={{textAlign:'center', padding:24}}><button disabled={loadingMore} onClick={() => setPageView(nextPage)} style={{minHeight:44,padding:'10px 24px',borderRadius:10,cursor:'pointer'}}>{loadingMore ? 'Loading more...' : 'Load more products'}</button></div>}
            </main>

            {showTopBtn && (
                <button
                    type="button"
                    aria-label="Back to top"
                    onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                    style={{
                        position: 'fixed',
                        bottom: 92,
                        right: 18,
                        zIndex: 40,
                        padding: '10px 14px',
                        borderRadius: 999,
                        border: '1px solid #cbd5e1',
                        backgroundColor: '#0f172a',
                        color: '#ffffff',
                        fontWeight: 700,
                        fontSize: 12,
                        cursor: 'pointer',
                        boxShadow: '0 6px 18px rgba(15, 23, 42, 0.25)',
                    }}
                >
                    ↑ Top
                </button>
            )}

            <Footer />
        </div>
    );
}
