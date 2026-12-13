// The how-it-works page: static words, with only its styles and PostHog to load.
import { analytics } from '../browser-analytics.ts';
import './style.css';

analytics.start();
