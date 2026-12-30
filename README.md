# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## React Compiler

The React Compiler is enabled on this template. See [this documentation](https://react.dev/learn/react-compiler) for more information.

Note: This will impact Vite dev & build performances.

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.

## 2027 booking prices

- Charge each occupied 2027 night at its applicable seasonal rate (April–September peak, October–March off-peak), using the chosen Family/Non-family classification and the 1–3 or 4+ band for guests aged five or over. For stays crossing from 2026 into 2027, use legacy rates for the 2026 nights and charge only one £100 cleaning fee for the entire stay.
- The request form shows no prices. It collects the age-5+ count for 2027 nights and legacy categories only when 2026 nights are present. Use the existing family classification and save the age-5+ count in the existing `breakdown` JSON.
- Existing pending requests are priced as part of approval. If there is no age-5+ count in the saved breakdown, add up their four existing guest counts. No bulk update or database migration is required. Confirmations and reminders use the stored amount; sending an email does not alter a past or approved booking.
- Run the isolated pricing regression tests with `node --experimental-test-module-mocks --test tests/*.test.js` on Node.js 22. The tests use fake database and email services.
