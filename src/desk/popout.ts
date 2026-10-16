// Pop-out window shell: Dockview moves the panel's DOM here from the main window; the
// main window keeps owning data and rendering. This page only supplies styles + theme.
import './desk.css';
import { activeTheme, applyTheme } from './theme';
applyTheme(activeTheme());
window.addEventListener('storage', e => { if (e.key?.startsWith('tradedesk.desk.theme')) applyTheme(activeTheme()); });
