import Header from "../components/Header";
import CurtainIntro from "../components/CurtainIntro";
import CatalogSkeleton from "../components/CatalogSkeleton";
import SubcategoryComponent from "../components/SubcategoryComponent";
import SliderComponent from "../components/SliderComponent";
import CategoryShowcaseCard from "../components/CategoryShowcaseCard";
import BudgetBazaarComponent from "../components/BudgetBazaarComponent";
import Footer from "../components/Footer";
import { catalogData, warmBackend } from "../../services/FetchDjangoApiServices";
import { queryClient } from "../../services/queryClient";
import MainCategoryComponent from "../components/MainCategoryComponent";
import HowItWorksSection from "../components/HowItWorksSection";
import HomeFaqSection from "../components/HomeFaqSection";
import { useNavigate } from "react-router-dom";
import { useCallback, useMemo, useState, useEffect } from "react";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";

const HOME_BOOT_CACHE_KEY = 'dd_home_boot_v1';
const HOME_BOOT_CACHE_TTL_MS = 10 * 60 * 1000;

const parseBanners = (rows = []) => {
    const allImages = [];
    rows.forEach(banner => {
        if (banner.icon) {
            banner.icon.split(',').filter(img => img.trim()).forEach(iconImg => {
                allImages.push({
                    id: banner.id,
                    bannerdescription: banner.bannerdescription || '',
                    image: iconImg.trim(),
                });
            });
        }
    });
    return allImages;
};

const readCachedBootstrap = () => {
    const inMemory = queryClient?.getQueryData?.(['catalog', 'user_home_bootstrap', null]);
    if (inMemory?.status && Array.isArray(inMemory.maincategories)) return inMemory;
    try {
        const raw = typeof window !== 'undefined' ? window.sessionStorage?.getItem(HOME_BOOT_CACHE_KEY) : null;
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && (Date.now() - Number(parsed.ts || 0)) < HOME_BOOT_CACHE_TTL_MS && parsed.data?.status && Array.isArray(parsed.data.maincategories)) {
            return parsed.data;
        }
    } catch {
        // Ignore private browsing / quota issues
    }
    return null;
};

const writeCachedBootstrap = (boot) => {
    try {
        if (typeof window !== 'undefined' && boot?.status && Array.isArray(boot.maincategories)) {
            window.sessionStorage?.setItem(HOME_BOOT_CACHE_KEY, JSON.stringify({ ts: Date.now(), data: boot }));
        }
    } catch {
        // Ignore storage quota issues
    }
};

const uniqueProducts = (items = []) => {
    const byListing = new Map();
    items.forEach((item) => {
        const key = item?.listing_id || (item?.id ? `${item.id}_${item.color || 'default'}` : '');
        if (key && !byListing.has(key)) byListing.set(key, item);
    });
    return Array.from(byListing.values());
};

export default function Home(props) {
    const navigate = useNavigate();
    const theme = useTheme();
    const sm_matches = useMediaQuery(theme.breakpoints.down('sm'));
    const initialBoot = useMemo(() => readCachedBootstrap(), []);
    const [listBanner, setListBanner] = useState(() => initialBoot ? parseBanners(initialBoot.banners || []) : []);
    useEffect(() => { warmBackend(); }, []);
    const [loading, setLoading] = useState(() => !initialBoot);
    const [loadError, setLoadError] = useState(false);
    const [reload, setReload] = useState(0);
    const [listSubCategory, setSubCategoryList] = useState(() => initialBoot?.subcategories || []);
    const [exploreCategories, setExploreCategories] = useState(() => (
        initialBoot ? (Array.isArray(initialBoot.explore_categories) ? initialBoot.explore_categories : (initialBoot.subcategories || [])) : []
    ));
    const [listMainCategory, setMainCategoryList] = useState(() => initialBoot?.maincategories || []);
    const [menProducts, setMenProducts] = useState(() => initialBoot ? uniqueProducts(initialBoot.men_products || []) : []);
    const [womenProducts, setWomenProducts] = useState(() => initialBoot ? uniqueProducts(initialBoot.women_products || []) : []);
    const [menCategory, setMenCategory] = useState(() => initialBoot?.maincategories?.find(c => (c.maincategoryname || '').toLowerCase() === 'men') || null);
    const [womenCategory, setWomenCategory] = useState(() => initialBoot?.maincategories?.find(c => (c.maincategoryname || '').toLowerCase() === 'women') || null);
    const [budgetDeals, setBudgetDeals] = useState(() => Array.isArray(initialBoot?.budget_deals) ? initialBoot.budget_deals : null);

    const applyBanners = useCallback((rows = []) => {
        setListBanner(parseBanners(rows));
    }, []);

    const fetchAllBanners = useCallback(async () => {
        const result = await catalogData('user_banner_list');
        if (result && result.status && Array.isArray(result.data)) {
            applyBanners(result.data);
        } else {
            setListBanner([]); setLoadError(true);
        }
    }, [applyBanners]);

    const fetchAllSubCategoryList = useCallback(async () => {
        const result = await catalogData('user_subcategory_list');
        if (result && result.status) {
            const rows = result.data || [];
            setSubCategoryList(rows);
            setExploreCategories(rows);
        } else {
            setSubCategoryList([]); setExploreCategories([]); setLoadError(true);
        }
    }, []);

    const fetchCategoryProducts = useCallback(async (categories) => {
        const menCat = categories.find(c => (c.maincategoryname || '').toLowerCase() === 'men');
        const womenCat = categories.find(c => (c.maincategoryname || '').toLowerCase() === 'women');

        setMenCategory(menCat);
        setWomenCategory(womenCat);

        await Promise.all([[menCat, setMenProducts], [womenCat, setWomenProducts]].map(async ([category, update]) => {
            if (!category?.id) { update([]); return; }
            const result = await catalogData('user_products_maincategory', { maincategoryid: category.id, limit: 8, curated_only: 1 });
            if (!result?.status) setLoadError(true);
            update(uniqueProducts(result?.data || []));
        }));
    }, []);

    const fetchAllMainCategoryList = useCallback(async () => {
        const result = await catalogData('user_maincategory_list');
        if (result && result.status) {
            const categories = result.data || [];
            setMainCategoryList(categories);
            await fetchCategoryProducts(categories);
        } else {
            setMainCategoryList([]);
            setLoadError(true);
        }
    }, [fetchCategoryProducts]);

    const loadHomeData = useCallback(async () => {
        const boot = await catalogData('user_home_bootstrap');
        if (boot && boot.status && Array.isArray(boot.maincategories)) {
            queryClient?.setQueryData?.(['catalog', 'user_maincategory_list', null], { status: true, data: boot.maincategories });
            queryClient?.setQueryData?.(['catalog', 'user_subcategory_list', null], { status: true, data: boot.subcategories || [] });
            queryClient?.setQueryData?.(['catalog', 'user_banner_list', null], { status: true, data: boot.banners || [] });
            if (Array.isArray(boot.budget_deals)) {
                queryClient?.setQueryData?.(['catalog', 'user_budget_bazaar_list', null], { status: true, data: boot.budget_deals });
            }
            applyBanners(boot.banners || []);
            const subs = boot.subcategories || [];
            setSubCategoryList(subs);
            setExploreCategories(Array.isArray(boot.explore_categories) ? boot.explore_categories : subs);
            const categories = boot.maincategories || [];
            setMainCategoryList(categories);
            setMenCategory(categories.find(c => (c.maincategoryname || '').toLowerCase() === 'men') || null);
            setWomenCategory(categories.find(c => (c.maincategoryname || '').toLowerCase() === 'women') || null);
            setMenProducts(uniqueProducts(boot.men_products || []));
            setWomenProducts(uniqueProducts(boot.women_products || []));
            if (Array.isArray(boot.budget_deals)) setBudgetDeals(boot.budget_deals);
            writeCachedBootstrap(boot);
            return;
        }
        await Promise.all([fetchAllBanners(), fetchAllSubCategoryList(), fetchAllMainCategoryList()]);
    }, [applyBanners, fetchAllBanners, fetchAllMainCategoryList, fetchAllSubCategoryList]);

    const handleSubCategoryClick = (item) => {
        navigate('/productpage', { state: { products: item, pageView: 'SubCategoryComponent' } });
    };

    const handleBudgetDealClick = (deal) => {
        if (deal && (deal.title || deal.price_tag)) {
            navigate('/productpage', {
                state: {
                    pageView: 'BudgetBazaarComponent',
                    dealId: deal.id,
                    products: {
                        id: deal.subcategoryid,
                        maincategoryid: deal.maincategoryid,
                        subcategoryname: deal.title
                    },
                    dealTitle: `${deal.title} (${deal.price_tag})`,
                    maxPrice: deal.max_price
                }
            });
            return;
        }
        handleSubCategoryClick(deal);
    };

    const handleProductClick = (item) => {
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

    const handleBannerClick = (item, index) => {
        if (!listMainCategory.length) return;
        const desc = (typeof item === 'object' ? item.bannerdescription : '')?.toLowerCase() || '';
        if (desc) {
            const matchedCategory = listMainCategory.find(cat =>
                cat.maincategoryname && desc.includes(cat.maincategoryname.toLowerCase())
            );
            if (matchedCategory) {
                navigate('/productpage', { state: { products: matchedCategory, pageView: 'MainCategoryComponent' } });
                return;
            }
            const matchedSub = listSubCategory.find(sub =>
                sub.subcategoryname && desc.includes(sub.subcategoryname.toLowerCase())
            );
            if (matchedSub) {
                navigate('/productpage', { state: { products: matchedSub, pageView: 'SubCategoryComponent' } });
                return;
            }
        }
        const targetCategory = listMainCategory[(index || 0) % listMainCategory.length] || listMainCategory[0];
        navigate('/productpage', { state: { products: targetCategory, pageView: 'MainCategoryComponent' } });
    };

    useEffect(() => {
        if (!initialBoot || reload > 0) {
            setLoading(true);
        }
        setLoadError(false);
        loadHomeData().finally(() => setLoading(false));
    }, [loadHomeData, reload, initialBoot]);

    return (
        <div style={{ position: 'relative', width: '100%', maxWidth: '100%', overflowX: 'clip', backgroundColor: '#f8fafc', minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
            <CurtainIntro ready={!loading} minDuration={initialBoot ? 0 : 120} maxDuration={900} />
            <Header />
            {loading ? (
                <main style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', flexGrow: 1 }}>
                    <CatalogSkeleton hero />
                </main>
            ) : (
            <>
            {loadError && <div role="alert" style={{ padding: 24 }}>Some collections could not load. <button onClick={() => setReload(value => value + 1)}>Retry collections</button></div>}
            {!loadError && !listMainCategory.length && <p style={{ padding: 24 }}>New collections are coming soon.</p>}

            <main style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', flexGrow: 1 }}>
                <h1 className="sr-only">Doordrape: Doorstep Try &amp; Buy Fashion — Try Clothes at Home Before You Buy</h1>
                {/* Hero Banner Carousel */}
                <section style={{ width: '100%', padding: sm_matches ? '8px 10px 0' : '16px 16px 0', boxSizing: 'border-box' }}>
                    <SliderComponent data={listBanner} onBannerClick={handleBannerClick} />
                </section>

                {/* Trust & Value Proposition Strip */}
                <section style={{ width: '100%', maxWidth: 1360, padding: sm_matches ? '12px 16px 0' : '20px 16px 0', boxSizing: 'border-box' }}>
                    <div style={{
                        display: 'grid',
                        gridTemplateColumns: sm_matches ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)',
                        gap: sm_matches ? 10 : 16,
                        backgroundColor: '#ffffff',
                        border: '1px solid #e2e8f0',
                        borderRadius: sm_matches ? '12px' : '16px',
                        padding: sm_matches ? '14px 12px' : '16px 20px',
                        boxShadow: '0 2px 6px rgba(15, 23, 42, 0.03)',
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span style={{ fontSize: 20 }}>⚡</span>
                            <div>
                                <strong style={{ display: 'block', fontSize: sm_matches ? '12px' : '13px', color: '#0f172a' }}>Doorstep Delivery</strong>
                                <span style={{ fontSize: '11px', color: '#64748b' }}>Today, Tomorrow, Next Day</span>
                            </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span style={{ fontSize: 20 }}>👗</span>
                            <div>
                                <strong style={{ display: 'block', fontSize: sm_matches ? '12px' : '13px', color: '#0f172a' }}>15-Min Home Trial</strong>
                                <span style={{ fontSize: '11px', color: '#64748b' }}>Try multiple sizes</span>
                            </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span style={{ fontSize: 20 }}>💵</span>
                            <div>
                                <strong style={{ display: 'block', fontSize: sm_matches ? '12px' : '13px', color: '#0f172a' }}>Pay After Trial</strong>
                                <span style={{ fontSize: '11px', color: '#64748b' }}>Cash on Delivery / UPI</span>
                            </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span style={{ fontSize: 20 }}>🔄</span>
                            <div>
                                <strong style={{ display: 'block', fontSize: sm_matches ? '12px' : '13px', color: '#0f172a' }}>Instant Returns</strong>
                                <span style={{ fontSize: '11px', color: '#64748b' }}>Easy doorstep return</span>
                            </div>
                        </div>
                    </div>
                </section>

                {/* Subcategories Strip */}
                {exploreCategories.length > 0 && (
                    <section style={{ width: '100%', maxWidth: 1360, marginTop: sm_matches ? 28 : 40, padding: '0 16px', boxSizing: 'border-box' }}>
                        <div style={{ marginBottom: 16, textAlign: 'left' }}>
                            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '1px', color: '#64748b' }}>
                                Trending Categories
                            </div>
                            <h2 style={{ fontSize: 22, fontWeight: 800, color: '#0f172a', margin: '4px 0 0 0' }}>
                                Explore by Category
                            </h2>
                        </div>
                        <SubcategoryComponent data={exploreCategories} onItemClick={handleSubCategoryClick} />
                    </section>
                )}

                {/* Featured Collections: Women & Men (Displayed Horizontally Side-by-Side) */}
                {listMainCategory.length > 0 && (
                    <section style={{ width: '100%', maxWidth: 1360, marginTop: sm_matches ? 28 : 48, padding: '0 16px', boxSizing: 'border-box' }}>
                        <MainCategoryComponent data={listMainCategory} />
                    </section>
                )}

                {/* Budget Bazaar: 3-Tier Value Grid (Under ₹299, ₹399, ₹499) */}
                <section style={{ width: '100%', maxWidth: 1360, marginTop: sm_matches ? 24 : 48, padding: '0 16px', boxSizing: 'border-box' }}>
                    <BudgetBazaarComponent
                        subcategories={listSubCategory}
                        products={[...menProducts, ...womenProducts]}
                        initialDeals={budgetDeals}
                        onItemClick={handleBudgetDealClick}
                    />
                </section>

                {/* How It Works 3-Step Process */}
                <HowItWorksSection />

                {/* Section 1: Shop for Men (Showcase Card Matching Demo Layout) */}
                {menProducts.length > 0 && (
                    <section style={{ width: '100%', maxWidth: 1360, marginTop: sm_matches ? 24 : 48, padding: '0 16px', boxSizing: 'border-box' }}>
                        <CategoryShowcaseCard
                            title="Shop for Men"
                            items={menProducts}
                            onViewAll={() => menCategory && navigate('/productpage', { state: { products: menCategory, pageView: 'MainCategoryComponent' } })}
                            onItemClick={handleProductClick}
                            maxItems={8}
                        />
                    </section>
                )}

                {/* Section 2: Shop for Women (Showcase Card Matching Demo Layout) */}
                {womenProducts.length > 0 && (
                    <section style={{ width: '100%', maxWidth: 1360, marginTop: sm_matches ? 20 : 32, padding: '0 16px', boxSizing: 'border-box' }}>
                        <CategoryShowcaseCard
                            title="Shop for Women"
                            items={womenProducts}
                            onViewAll={() => womenCategory && navigate('/productpage', { state: { products: womenCategory, pageView: 'MainCategoryComponent' } })}
                            onItemClick={handleProductClick}
                            maxItems={8}
                        />
                    </section>
                )}

                {/* FAQ Section matching JSON-LD Schema */}
                <HomeFaqSection />
            </main>
            </>
            )}

            <Footer />
        </div>
    );
}
