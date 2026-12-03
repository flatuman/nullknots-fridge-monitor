import { render } from 'preact';
import '@fontsource/montserrat/400.css';
import '@fontsource/montserrat/600.css';
import '@fontsource/montserrat/700.css';
import 'uplot/dist/uPlot.min.css';
import './styles.css';
import { App } from './app';
import { registerSW } from './push';

const theme = localStorage.getItem('mn-theme');
if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;

registerSW().catch(() => {});
render(<App />, document.getElementById('app')!);
