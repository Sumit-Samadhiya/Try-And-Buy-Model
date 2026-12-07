import { useLocation, useNavigate } from "react-router-dom"
import { catalogData } from "../../services/FetchDjangoApiServices"
import { queryClient } from "../../services/queryClient"
import { preloadResponsiveImage } from "../../services/imageUrl"
import { useCallback, useEffect, useRef, useState } from "react"
import { trackProductView } from "../../services/analytics"
import ProductDetailsComponent from "../components/ProductDetailsComponent"
import Header from "../components/Header"
import Footer from "../components/Footer"
import CatalogSkeleton from "../components/CatalogSkeleton"
import { Container, Paper, Typography, Button } from "@mui/material"

export default function ProductDetailsPage(props){
    const location = useLocation()
    const navigate = useNavigate()
    const searchParams = new URLSearchParams(location.search)
    const productid =
        location.state?.productid ||
        location.state?.product?.id ||
        searchParams.get('productid') ||
        searchParams.get('id') ||
        props?.productid

    const numericProductId = Number(productid)
    const cachedResult = Number.isSafeInteger(numericProductId) && numericProductId > 0
        ? queryClient?.getQueryData?.(['catalog', 'user_productsdetails_by_id', { productid: numericProductId }])
        : null
    const initialCachedRows = cachedResult?.status && Array.isArray(cachedResult.data) ? cachedResult.data : []

    const [productList, setProductList] = useState(initialCachedRows)
    const [loading, setLoading] = useState(() => initialCachedRows.length === 0 && Boolean(productid))
    const [pageRefresh, setPageRefresh] = useState(false)
    const trackedProductIdRef = useRef(null)

    const fetchAllProducts = useCallback(async () => {
        if (!productid) {
            setLoading(false)
            setProductList([])
            return
        }
        const pid = Number(productid)
        const memCached = Number.isSafeInteger(pid) && pid > 0
            ? queryClient?.getQueryData?.(['catalog', 'user_productsdetails_by_id', { productid: pid }])
            : null
        if (memCached?.status && Array.isArray(memCached.data) && memCached.data.length > 0) {
            setProductList(memCached.data)
            setLoading(false)
            if (trackedProductIdRef.current !== pid) {
                trackedProductIdRef.current = pid
                trackProductView(memCached.data[0])
            }
            return
        }
        setLoading(true)
        const result = await catalogData('user_productsdetails_by_id', { productid: pid })
        if (result && result.status && Array.isArray(result.data)) {
            setProductList(result.data)
            if (result.data.length > 0 && trackedProductIdRef.current !== pid) {
                trackedProductIdRef.current = pid
                trackProductView(result.data[0])
            }
        } else {
            setProductList([])
        }
        setLoading(false)
    }, [productid])

    useEffect(() => {
        fetchAllProducts()
    }, [fetchAllProducts])

    useEffect(() => {
        if (location.state?.previewImage) {
            preloadResponsiveImage(location.state.previewImage, '(max-width: 960px) 92vw, 560px', false, [320, 480, 640]);
        }
    }, [location.state?.previewImage]);

    useEffect(() => {
        window.scrollTo({ top: 0, behavior: 'smooth' })
    }, [productid])

    if (loading) {
        return (
            <div>
                <Header />
                <CatalogSkeleton />
                <Footer />
            </div>
        )
    }

    if (!productid || (!loading && productList.length === 0)) {
        return (
            <div>
                <Header />
                <Container maxWidth="sm" sx={{ py: 8, textAlign: 'center' }}>
                    <Paper elevation={0} sx={{ p: 4, borderRadius: 3, border: '1px solid #e5e7eb' }}>
                        <Typography variant="h5" sx={{ fontWeight: 800, mb: 1, color: '#111827' }}>
                            Product Unavailable
                        </Typography>
                        <Typography variant="body2" sx={{ color: '#6b7280', mb: 3 }}>
                            The requested product could not be found or has no available sizes/colors at this moment.
                        </Typography>
                        <Button
                            variant="contained"
                            sx={{ bgcolor: '#111827', fontWeight: 700, textTransform: 'none' }}
                            onClick={() => navigate('/home')}
                        >
                            Browse Catalog
                        </Button>
                    </Paper>
                </Container>
                <Footer />
            </div>
        )
    }

    return (
        <div>
            <ProductDetailsComponent
                pageRefresh={pageRefresh}
                setPageRefresh={setPageRefresh}
                productList={productList}
                initialColor={location.state?.color || searchParams.get('color')}
                initialSize={location.state?.size || searchParams.get('size')}
            />
        </div>
    )
}
