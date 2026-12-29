/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-system', 'system-ui', 'sans-serif'],
        display: ['Sora', 'Inter', 'ui-sans-system', 'system-ui', 'sans-serif'],
      },
      colors: {
        ink: '#07050d',
        panel: '#100b1e',
        violet2: '#7c3aed',
      },
      boxShadow: {
        glow: '0 0 60px -12px rgba(168,85,247,.55)',
        card: '0 24px 60px -24px rgba(0,0,0,.8)',
      },
      animation: {
        'fade-up': 'fadeUp .55s cubic-bezier(.22,1,.36,1) both',
        'fade-in': 'fadeIn .4s ease both',
        float: 'float 9s ease-in-out infinite',
        'pulse-dot': 'pulseDot 2s ease-in-out infinite',
        shimmer: 'shimmer 1.6s linear infinite',
        'toast-in': 'toastIn .35s cubic-bezier(.22,1,.36,1) both',
        'scale-in': 'scaleIn .35s cubic-bezier(.22,1,.36,1) both',
      },
      keyframes: {
        fadeUp: { from: { opacity: 0, transform: 'translateY(16px)' }, to: { opacity: 1, transform: 'none' } },
        fadeIn: { from: { opacity: 0 }, to: { opacity: 1 } },
        float: { '0%,100%': { transform: 'translateY(0)' }, '50%': { transform: 'translateY(-14px)' } },
        pulseDot: { '0%,100%': { boxShadow: '0 0 0 0 rgba(74,222,128,.55)' }, '50%': { boxShadow: '0 0 0 5px rgba(74,222,128,0)' } },
        shimmer: { from: { backgroundPosition: '200% 0' }, to: { backgroundPosition: '-200% 0' } },
        toastIn: { from: { opacity: 0, transform: 'translateY(10px) scale(.97)' }, to: { opacity: 1, transform: 'none' } },
        scaleIn: { from: { opacity: 0, transform: 'scale(.96)' }, to: { opacity: 1, transform: 'scale(1)' } },
      },
    },
  },
  plugins: [],
};
