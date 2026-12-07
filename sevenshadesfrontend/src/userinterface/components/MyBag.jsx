import { drapeyFeedback } from '../../services/drapeyFeedback';
import { responsiveImage } from '../../services/imageUrl';
import { trackAddToCart, trackRemoveFromCart, trackCheckoutStep } from '../../services/analytics';
import { postData } from "../../services/FetchDjangoApiServices";
import { Alert, Button } from "@mui/material";
import PlusMinusComponent from "./PlusMinuComponent";
import { useDispatch, useSelector } from 'react-redux';
import './MyBagcs.css';
import { useNavigate } from "react-router-dom";
import { useEffect, useState } from "react";

export default function MyBag(props) {
    const items = props?.data || [];
    const user = useSelector((state) => state.user);
    const userData = Object.values(user)[0] || {};
    const dispatch = useDispatch();
    const navigate = useNavigate();
    const [previousOrders, setPreviousOrders] = useState(0);
    const [bagNotice, setBagNotice] = useState('');

    useEffect(() => {
        const fetchUserOrderCount = async () => {
            if (!userData?.mobileno) {
                setPreviousOrders(0);
                return;
            }

            const result = await postData('user_order_lifecycle_list', { mobileno: userData.mobileno });
            if (result?.status) {
                setPreviousOrders(result.intro_offer_available === true ? 0 : (result.data || []).filter(row => !(row.try_order?.status === 'CANCELLED' && !row.try_order?.dispatched_at)).length);
            } else {
                setPreviousOrders(0);
            }
        };

        fetchUserOrderCount();
    }, [userData?.mobileno]);

    const totalTryItems = items.filter((item) => (item.qty || 0) > 0).length;
    const referenceValue = items.reduce((total, item) => total + ((item.offerprice > 0 && item.offerprice <= item.price ? item.offerprice : item.price) * ((item.qty || 0) > 0 ? 1 : 0)), 0);
    const isFirstOrder = previousOrders === 0;
    const payableAmount = isFirstOrder ? 0 : 49;
    const billingItems = items.map((item) => ({
        id: item.id,
        size: item.selectedSize || item.size,
        color: item.color,
        name: item?.productid?.productname || item.productname,
        brand: item?.brandid?.brandname || 'Doordrape',
        qty: (item.qty || 0) > 0 ? 1 : 0,
        price: (item.offerprice > 0 && item.offerprice <= item.price ? item.offerprice : item.price) * ((item.qty || 0) > 0 ? 1 : 0),
    })).filter((item) => item.qty > 0);

    const handleChange = (value, product) => {
        const normalizedValue = value > 0 ? 1 : 0;
        const totalWithoutCurrent = totalTryItems - ((product.qty || 0) > 0 ? 1 : 0);

        if (totalWithoutCurrent + normalizedValue > 4) {
            setBagNotice('Maximum 4 items allowed per Try Bag booking.');
            drapeyFeedback('Maximum 4 items allowed in your Try Bag.', 'info');
            return;
        }
        setBagNotice('');
        const updatedProduct = { ...product, qty: normalizedValue };

        if (normalizedValue >= 1) {
            dispatch({ type: "ADD_PRODUCT", payLoad: [updatedProduct.id, updatedProduct] });
            trackAddToCart(updatedProduct);
            drapeyFeedback('YAAHOOO! 🎉 Bag updated! Looking sharp! 🛍️', 'add_to_cart');
        } else {
            dispatch({ type: "DELETE_PRODUCT", payLoad: [updatedProduct.id] });
            trackRemoveFromCart(updatedProduct);
        }

        props.setPageRefresh(!props.pageRefresh);
    };

    const handleScheduleTry = () => {
        if (!billingItems.length || billingItems.some(item => !item.size)) {
            const msg = "Please select a size for each product before checkout.";
            setBagNotice(msg);
            drapeyFeedback(msg, "error");
            return;
        }
        setBagNotice('');
        trackCheckoutStep('initiate_try_order', { total_items: totalTryItems, payable: payableAmount });
        const trialDetails = {
            payableAmount,
            totalTryItems,
            referenceValue,
            isFirstOrder,
            billingItems,
        };

        if (userData?.mobileno) {
            navigate('/displaycheckout', { state: trialDetails });
        } else {
            navigate('/signindisplay', { state: { redirectTo: '/displaycheckout', checkoutState: trialDetails } });
        }
    };

    const renderProducts = () => {
        return items.map((item) => {
            const photoSource = item.selectedImage || item.icon?.split(',')[0]?.trim() || item?.productid?.icon || '';
            return (
            <div key={item.id} className="product-card">
                <img
                    width={110}
                    height={147}
                    {...responsiveImage(photoSource, '140px', false, [320, 480])}
                    alt={item?.productid?.productname || item?.productname || "Trial product item"}
                    className="product-image"
                    loading="eager"
                    decoding="async"
                />
                <div className="product-details">
                    <div className="product-name">{item?.productid?.productname || item.productname}</div>
                    <div>Size: {item.selectedSize || item.size || "Please reselect"} · {item.color}</div>
                    <div className="product-brand">{item?.brandid?.brandname || 'Doordrape'}</div>
                    <div className="product-color">Color: {item.color || 'Selected at trial'}</div>
                    <div className="product-price">
                        {item.offerprice > 0 ? (
                            <div>
                                <span className="original-price">₹{item.price}</span>
                                <span className="offer-price">₹{item.offerprice}</span>
                            </div>
                        ) : (
                            <div>₹{item.price}</div>
                        )}
                    </div>
                    <div className="total-price">
                        Reference Value: ₹{(item.offerprice > 0 && item.offerprice <= item.price ? item.offerprice : item.price) * ((item.qty || 0) > 0 ? 1 : 0)}
                    </div>
                    <div className="quantity-control">
                        <PlusMinusComponent
                            value={item.qty}
                            onChange={(value) => handleChange(value, item)}
                            addLabel="Add to Try Bag"
                            disableIncrement={totalTryItems >= 4}
                            helperText={totalTryItems >= 4 ? 'Maximum 4 items allowed in Try Cart.' : 'Each style can be selected once in Try Cart.'}
                        />
                    </div>
                </div>
            </div>
            );
        });
    };

    const summaryPanel = () => {
        return (
            <div className="payment-summary">
                <div>
                    <h2>Trial Summary</h2>
                    <p className="summary-subtitle">Select up to 4 styles for a 15-minute doorstep trial with ₹0 upfront.</p>
                </div>
                {bagNotice && <Alert severity="warning" style={{ marginBottom: 10 }}>{bagNotice}</Alert>}
                <div className="summary-row">
                    <div><h3>Try Items:</h3></div>
                    <div><h3>{totalTryItems} / 4</h3></div>
                </div>
                <div className="summary-row">
                    <div><h3>Reference Value:</h3></div>
                    <div><h3>₹{referenceValue}</h3></div>
                </div>
                <div className="summary-row">
                    <div><h3>{isFirstOrder ? 'First Standard Trial:' : 'Trial Fee (if 0 kept):'}</h3></div>
                    <div><h3>{isFirstOrder ? 'Free' : '₹49 (SOS ₹99)'}</h3></div>
                </div>
                <div className="summary-row">
                    <div><h3>Upfront Payment:</h3></div>
                    <div><h3>₹0 (Cash or UPI at Doorstep)</h3></div>
                </div>
                <div className="checkout-button" style={{ marginTop: 12, marginBottom: 12 }}>
                    <Button
                        onClick={handleScheduleTry}
                        variant="contained"
                        fullWidth
                        sx={{
                            backgroundColor: '#0f172a',
                            color: '#ffffff',
                            height: '48px',
                            borderRadius: '10px',
                            fontSize: '15px',
                            fontWeight: 700,
                            textTransform: 'none',
                            boxShadow: '0 4px 12px rgba(15, 23, 42, 0.18)',
                            '&:hover': {
                                backgroundColor: '#1e293b',
                                boxShadow: '0 6px 16px rgba(15, 23, 42, 0.25)',
                            }
                        }}
                        disabled={items.length === 0}
                    >
                        Proceed To Address &rarr;
                    </Button>
                </div>
                <div className="billing-items-wrap">
                    <div className="trial-title">Items In This Trial</div>
                    {billingItems.map((item) => (
                        <div key={item.id} className="billing-item-row">
                            <div>
                                <div className="billing-item-name">{item.name}</div>
                                <div className="billing-item-meta">{item.brand} • Size {item.size}</div>
                            </div>
                            <div className="billing-item-price">₹{item.price}</div>
                        </div>
                    ))}
                </div>
                <hr className="divider" />
                <Alert severity="success" style={{ marginTop: 10 }}>
                    No prepaid charge. Pay Cash or UPI QR at doorstep only for kept items (delivery timing confirmed by call).
                </Alert>
            </div>
        );
    };

    if (items.length === 0) {
        return (
            <div className="container">
                <div className="payment-summary" style={{ width: '100%', textAlign: 'center', padding: '48px 24px' }}>
                    <h2 style={{ fontSize: '24px', fontWeight: 800, color: '#0f172a', marginBottom: '8px' }}>Your Try Bag is empty</h2>
                    <p style={{ color: '#64748b', marginBottom: '24px' }}>Select up to 4 items and schedule a risk-free doorstep trial.</p>
                    <Button
                        variant="contained"
                        sx={{
                            backgroundColor: '#0f172a',
                            height: '46px',
                            px: 4,
                            borderRadius: '10px',
                            fontWeight: 700,
                            textTransform: 'none',
                            '&:hover': { backgroundColor: '#1e293b' }
                        }}
                        onClick={() => navigate('/home')}
                    >
                        Explore Curated Catalog &rarr;
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <div className="container">
            <div className="products-container">{renderProducts()}</div>
            <div className="payment-container">{summaryPanel()}</div>
        </div>
    );
}
