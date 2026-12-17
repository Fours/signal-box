// The hunt page: static words, with the how-it-works page's styles, its own, and PostHog to load.
import { analytics } from '../browser-analytics.ts';
import '../how-it-works/style.css';
import './style.css';

analytics.start();
