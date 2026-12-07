import BrandLogo from './BrandLogo';
import imageUrl from '../../services/imageUrl';
import * as React from 'react';
import { useState, useEffect, lazy, Suspense } from 'react';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import { Button, Badge } from '@mui/material';
import IconButton from '@mui/material/IconButton';
import ButtonBase from '@mui/material/ButtonBase';
import MenuIcon from '@mui/icons-material/Menu';
import { Divider, Grid } from '@mui/material';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import ShoppingBagOutlinedIcon from '@mui/icons-material/ShoppingBagOutlined';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import SearchBarComponent from './SearchBarComponent';
import { useTheme } from '@mui/material/styles';
import UseMediaQuery from '@mui/material/useMediaQuery';
import { catalogData, postData, getData } from '../../services/FetchDjangoApiServices';
import DrawerComponent from './DrawerComponent';
const MobileSearchOverlay = lazy(() => import('./MobileSearchOverlay'));
import { useSelector } from 'react-redux';
import { useNavigate, Link } from 'react-router-dom';

export default function Header() {
    const theme = useTheme();
    const products = useSelector(state => state.product);
    const keys = Object.values(products);
    const user = useSelector(state => state.user);
    let userData = {};
    try {
        userData = Object.values(user)[0];
    } catch (e) { }

    const navigate = useNavigate();
    const md_matches = UseMediaQuery(theme.breakpoints.down('md'), { noSsr: true });
    const sm_matches = UseMediaQuery(theme.breakpoints.down('sm'), { noSsr: true });
    const [open, setOpen] = useState(false);
    const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
    const [subCategoryList, setSubCategoryList] = useState([]);
    const [backgroundColor, setBgStatus] = useState(null);
    const [categories, setCategories] = useState([]);
    const menId = categories.find(c => c.maincategoryname?.toLowerCase() === 'men')?.id;
    const womenId = categories.find(c => c.maincategoryname?.toLowerCase() === 'women')?.id;
    const [brandList, setBrandList] = useState([]);
    const [statusSubMenu, setStatusSubMenu] = useState(false);

    const fetchCatalog = typeof catalogData === 'function' ? catalogData : getData;

    const fetchAllSubCategory = async (id) => {
        if (!id) return;
        setBgStatus(id);
        const subRes = await fetchCatalog('user_subcategory_list');
        if (subRes?.status && Array.isArray(subRes.data)) {
            setSubCategoryList(subRes.data.filter(item => Number(item.maincategoryid) === Number(id) || item.for_both));
            return;
        }
        const result = await postData('user_mysubcategory_list_by_maincategoryid', { maincategoryid: id });
        setSubCategoryList(result?.data || []);
    };

    const fetchAllBrands = async (sid) => {
        const result = await getBrandsByCategory(sid);
        setBrandList(result);
    };

    const getBrandsByCategory = async (sid) => {
        const productsBySub = await fetchCatalog(`user_product_list?subcategoryid=${sid}&page=1&page_size=24`);
        const filteredProducts = productsBySub?.data || [];
        const uniqueBrand = {};
        filteredProducts.forEach((item) => {
            if (item?.brandid?.id) {
                uniqueBrand[item.brandid.id] = item.brandid;
            }
        });
        return Object.values(uniqueBrand);
    };

    const handleDrawerOpen = () => {
        setOpen(true);
    };

    useEffect(() => {
        if (sm_matches) return;
        fetchCatalog('user_maincategory_list').then(result => {
            const rows = result?.data || [];
            setCategories(rows);
        });
    }, [sm_matches]);

    const showAllSubCategory = () => {
        return subCategoryList.map((item) => {
            return (
                <div
                    key={item.id}
                    onMouseOver={() => handleSubMenu(item)}
                    onClick={() => navigate('/productpage', { state: { products: item, pageView: 'SubCategoryComponent' } })}
                    style={{
                        marginRight: 20,
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        padding: '4px 10px',
                        borderRadius: '6px',
                        transition: 'all 0.15s ease',
                        whiteSpace: 'nowrap',
                        color: '#f8fafc',
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.12)'}
                    onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                >
                    {item.subcategoryname}
                </div>
            );
        });
    };

    const showAllBrands = () => {
        return brandList.map((item) => {
            return (
                <div
                    key={item.id}
                    onClick={() => {
                        setStatusSubMenu(false);
                        navigate('/productpage', { state: { products: item, pageView: 'BrandComponent' } });
                    }}
                    style={{
                        padding: '6px 8px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        cursor: 'pointer',
                        borderRadius: 6,
                        transition: 'background-color 0.15s ease'
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#f1f5f9'}
                    onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                >
                    <img src={imageUrl(item?.icon)} alt={item?.brandname || "Brand logo"} style={{ width: 24, height: 24, objectFit: 'contain' }} />
                    <span style={{ fontSize: 13, fontWeight: 600, color: '#111827' }}>{item?.brandname}</span>
                </div>
            );
        });
    };

    const handleSubMenu = (item) => {
        fetchAllBrands(item.id);
        setStatusSubMenu(true);
    };

    const handleGotoCartPage = () => {
        navigate('/mybagdisplay');
    };

    const handleLoginPage = () => {
        if (userData?.mobileno) {
            navigate('/profile');
        } else {
            navigate('/signindisplay');
        }
    };

    const showSubMenu = () => {
        return (
            <div
                onMouseLeave={() => setStatusSubMenu(false)}
                style={{
                    width: '640px',
                    maxHeight: '340px',
                    backgroundColor: '#ffffff',
                    position: 'absolute',
                    zIndex: 99,
                    left: 120,
                    top: 108,
                    padding: 20,
                    borderRadius: 12,
                    boxShadow: '0 16px 36px rgba(15, 23, 42, 0.15)',
                    border: '1px solid #e2e8f0',
                }}
            >
                <Grid container spacing={2}>
                    <Grid item xs={6}>
                        <div style={{ fontWeight: 800, fontSize: 12, color: '#64748b', letterSpacing: '0.8px', marginBottom: 8 }}>
                            FEATURED BRANDS
                            <Divider sx={{ my: 1 }} />
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 220, overflowY: 'auto' }}>
                            {showAllBrands()}
                        </div>
                    </Grid>
                    <Grid item xs={6}>
                        <div style={{ fontWeight: 800, fontSize: 12, color: '#64748b', letterSpacing: '0.8px', marginBottom: 8 }}>
                            TRY & BUY SERVICE
                            <Divider sx={{ my: 1 }} />
                        </div>
                        <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.6 }}>
                            <p style={{ margin: '0 0 8px 0' }}>• Choose multiple sizes or colors</p>
                            <p style={{ margin: '0 0 8px 0' }}>• Doorstep delivery with scheduled call</p>
                            <p style={{ margin: '0 0 8px 0' }}>• Cash on Delivery</p>
                            <p style={{ margin: 0, fontWeight: 700, color: '#0f172a' }}>• Pay only for what you keep</p>
                        </div>
                    </Grid>
                </Grid>
            </div>
        );
    };

    return (
        <Box sx={{ flexGrow: 1, position: 'sticky', top: 0, zIndex: 1100 }}>
            {/* Primary Luxury Emerald Header (matching user profile) */}
            <AppBar
                elevation={0}
                position="static"
                sx={{
                    background: 'linear-gradient(135deg, #064e3b 0%, #065f46 55%, #022c22 100%)',
                    borderBottom: '1px solid rgba(16, 185, 129, 0.25)',
                    boxShadow: '0 4px 20px rgba(6, 78, 59, 0.25)',
                }}
            >
                <Toolbar sx={{ height: 68, px: { xs: 1.25, sm: 3 }, gap: { xs: 0.5, sm: 1 } }}>
                    {sm_matches && (
                        <IconButton
                            size="medium"
                            edge="start"
                            color="inherit"
                            aria-label="menu"
                            sx={{ mr: 0.25 }}
                            onClick={handleDrawerOpen}
                        >
                            <MenuIcon />
                        </IconButton>
                    )}

                    {/* Logo & Brand Name */}
                    <Link
                        to="/home"
                        aria-label="Doordrape Home"
                        style={{ cursor: 'pointer', display: 'flex', alignItems: 'baseline', gap: 6, textDecoration: 'none', flexShrink: 0 }}
                    >
                        <Typography
                            variant="h6"
                            component="div"
                            sx={{
                                fontFamily: "'Plus Jakarta Sans', sans-serif",
                                fontWeight: 800,
                                fontSize: { xs: 18, sm: 24 },
                                letterSpacing: '-0.02em',
                                color: '#ffffff',
                            }}
                        >
                            <BrandLogo light size={sm_matches ? 22 : 28} />
                        </Typography>
                    </Link>

                    {/* Men / Women Switcher */}
                    {!sm_matches && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 28 }}>
                            <Button
                                onClick={() => {
                                    const menCat = categories.find(c => c.maincategoryname?.toLowerCase() === 'men');
                                    if (menCat) {
                                        navigate('/productpage', { state: { products: menCat, pageView: 'MainCategoryComponent' } });
                                    } else {
                                        fetchAllSubCategory(menId);
                                        navigate('/productpage?title=Men');
                                    }
                                }}
                                onMouseOver={() => fetchAllSubCategory(menId)}
                                sx={{
                                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                                    fontSize: 14,
                                    fontWeight: 700,
                                    borderRadius: '8px',
                                    px: 2,
                                    py: 0.6,
                                    textTransform: 'none',
                                    color: '#ffffff',
                                    backgroundColor: backgroundColor === menId ? 'rgba(16, 185, 129, 0.3)' : 'transparent',
                                    border: backgroundColor === menId ? '1px solid rgba(52, 211, 153, 0.4)' : '1px solid transparent',
                                    '&:hover': { backgroundColor: 'rgba(16, 185, 129, 0.25)' }
                                }}
                            >
                                Men
                            </Button>
                            <Button
                                onClick={() => {
                                    const womenCat = categories.find(c => c.maincategoryname?.toLowerCase() === 'women');
                                    if (womenCat) {
                                        navigate('/productpage', { state: { products: womenCat, pageView: 'MainCategoryComponent' } });
                                    } else {
                                        fetchAllSubCategory(womenId);
                                        navigate('/productpage?title=Women');
                                    }
                                }}
                                onMouseOver={() => fetchAllSubCategory(womenId)}
                                sx={{
                                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                                    fontSize: 14,
                                    fontWeight: 700,
                                    borderRadius: '8px',
                                    px: 2,
                                    py: 0.6,
                                    textTransform: 'none',
                                    color: '#ffffff',
                                    backgroundColor: backgroundColor === womenId ? 'rgba(16, 185, 129, 0.3)' : 'transparent',
                                    border: backgroundColor === womenId ? '1px solid rgba(52, 211, 153, 0.4)' : '1px solid transparent',
                                    '&:hover': { backgroundColor: 'rgba(16, 185, 129, 0.25)' }
                                }}
                            >
                                Women
                            </Button>
                        </div>
                    )}

                    {/* Search Bar */}
                    {md_matches ? <div style={{ flexGrow: 1 }} /> : <SearchBarComponent />}

                    {/* Actions: Search (Mobile), Account & Try Bag */}
                    <div style={{
                        marginLeft: 'auto',
                        display: 'flex',
                        alignItems: 'center',
                        gap: sm_matches ? 4 : md_matches ? 12 : 20,
                        flexShrink: 0,
                    }}>
                        {/* Mobile Search Icon Button */}
                        {md_matches && (
                            <ButtonBase
                                onClick={() => setMobileSearchOpen(true)}
                                aria-label="Search products"
                                data-testid="mobile-search-toggle"
                                sx={{ '&.Mui-focusVisible': { outline: '2px solid white', outlineOffset: 3 } }}
                                style={{
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'center',
                                    cursor: 'pointer',
                                    padding: sm_matches ? '4px 5px' : '4px 8px',
                                    borderRadius: '8px',
                                    minWidth: sm_matches ? 38 : 44,
                                    minHeight: 44,
                                    justifyContent: 'center',
                                    transition: 'background-color 0.15s ease',
                                }}
                                onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.1)'}
                                onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                            >
                                <SearchOutlinedIcon style={{ fontSize: 24, color: '#ffffff' }} />
                                <span style={{ fontSize: 11, fontWeight: 600, color: '#d1fae5' }}>
                                    Search
                                </span>
                            </ButtonBase>
                        )}

                        <ButtonBase
                            onClick={handleLoginPage}
                            sx={{ '&.Mui-focusVisible': { outline: '2px solid white', outlineOffset: 3 } }}
                            style={{
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                cursor: 'pointer',
                                padding: sm_matches ? '4px 5px' : '4px 8px',
                                borderRadius: '8px',
                                transition: 'background-color 0.15s ease',
                                whiteSpace: 'nowrap',
                            }}
                            onMouseEnter={(e) => {
                                e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.1)';
                                if (userData?.fname) import('../screens/ProfilePage').catch(() => {});
                                else import('../screens/SignInDisplay').catch(() => {});
                            }}
                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                        >
                            <PersonOutlineIcon style={{ fontSize: 22, color: '#ffffff' }} />
                            <span style={{ fontSize: 11, fontWeight: 600, color: '#d1fae5', whiteSpace: 'nowrap' }}>
                                {userData?.fname || 'Sign In'}
                            </span>
                        </ButtonBase>

                        <ButtonBase
                            onClick={handleGotoCartPage}
                            sx={{ '&.Mui-focusVisible': { outline: '2px solid white', outlineOffset: 3 } }}
                            style={{
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                cursor: 'pointer',
                                padding: sm_matches ? '4px 5px' : '4px 8px',
                                borderRadius: '8px',
                                transition: 'background-color 0.15s ease',
                                whiteSpace: 'nowrap',
                            }}
                            onMouseEnter={(e) => {
                                e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.1)';
                                import('../screens/MyBagDisplay').catch(() => {});
                            }}
                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                        >
                            <Badge
                                badgeContent={keys.length}
                                sx={{
                                    '& .MuiBadge-badge': {
                                        backgroundColor: '#10b981',
                                        color: '#ffffff',
                                        fontWeight: 800,
                                        fontSize: 11,
                                        boxShadow: '0 2px 6px rgba(0,0,0,0.3)',
                                    }
                                }}
                            >
                                <ShoppingBagOutlinedIcon style={{ fontSize: 22, color: '#ffffff' }} />
                            </Badge>
                            <span style={{ fontSize: 11, fontWeight: 600, color: '#d1fae5', whiteSpace: 'nowrap' }}>
                                Try Bag
                            </span>
                        </ButtonBase>
                    </div>
                </Toolbar>
            </AppBar>

            {mobileSearchOpen && (
                <Suspense fallback={null}>
                    <MobileSearchOverlay open={mobileSearchOpen} onClose={() => setMobileSearchOpen(false)} />
                </Suspense>
            )}
            {open && <DrawerComponent open={open} setOpen={setOpen} />}
        </Box>
    );
}
