import { useRef, useState } from 'react';
import Slider from 'react-slick';
import 'slick-carousel/slick/slick.css';
import 'slick-carousel/slick/slick-theme.css';
import { responsiveImage } from '../../services/imageUrl';
import './StorefrontCarousels.css';

export default function SliderComponent({ data = [], onBannerClick }) {
  const sliderRef = useRef(null);
  const [paused, setPaused] = useState(false);
  const slides = data
    .map(value => typeof value === 'object' ? value : { image: value })
    .filter(value => value?.image?.trim());
  if (!slides.length) return null;
  const toggleAutoplay = () => {
    setPaused(prev => {
      const next = !prev;
      if (next) sliderRef.current?.slickPause?.();
      else sliderRef.current?.slickPlay?.();
      return next;
    });
  };
  return <div className="home-banner">
    <Slider
      ref={sliderRef}
      dots={slides.length > 1}
      arrows={slides.length > 1}
      infinite={slides.length > 1}
      speed={500}
      slidesToShow={1}
      slidesToScroll={1}
      autoplay={slides.length > 1 && !paused}
      autoplaySpeed={4000}
      pauseOnHover={true}
    >
      {slides.map((item, index) => {
        const [audience = 'Featured', headline = 'Try it at home', subline = 'Pay only for what you keep'] = String(item.bannerdescription || '').split('|');
        const women = audience.trim().toLowerCase() === 'women';
        return <div key={item.image + index}>
        <button type="button" className={`home-banner-slide ${women ? 'home-banner-slide-women' : 'home-banner-slide-men'}`} onClick={() => onBannerClick?.(item, index)} aria-label={`Shop ${audience.trim()} collection`}>
          <img width={1600} height={600} {...responsiveImage(item.image, '100vw', true)} loading={index === 0 ? 'eager' : 'lazy'} fetchPriority={index === 0 ? 'high' : 'auto'} decoding="async" alt={`${audience.trim()} fashion collection`} />
          <span className="home-banner-copy">
            <span className="home-banner-eyebrow">Doordrape · Try & Buy</span>
            <strong>{headline.trim()}</strong>
            <span>{subline.trim()}</span>
            <span className="home-banner-cta">Shop {audience.trim()} →</span>
          </span>
        </button>
      </div>})}
    </Slider>
    {slides.length > 1 && (
      <button
        type="button"
        onClick={toggleAutoplay}
        aria-label={paused ? 'Resume banner slideshow' : 'Pause banner slideshow'}
        aria-pressed={paused}
        style={{
          position: 'absolute',
          bottom: 12,
          right: 12,
          zIndex: 4,
          padding: '6px 10px',
          minHeight: 32,
          borderRadius: 999,
          border: '1px solid rgba(15, 23, 42, 0.2)',
          backgroundColor: 'rgba(255, 255, 255, 0.92)',
          color: '#0f172a',
          fontSize: 11,
          fontWeight: 700,
          cursor: 'pointer',
        }}
      >
        {paused ? 'Play' : 'Pause'}
      </button>
    )}
  </div>;
}
