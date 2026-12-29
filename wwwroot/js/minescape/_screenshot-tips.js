// Fills in how to get a screenshot into the clipboard, and from there onto the
// page, on the visitor's own system. The page's markup has a general wording
// that stays for systems not listed here.

const PASTE = 'Use CTRL+V to upload image from clipboard';

// The first match counts: Android also says Linux.
const SYSTEMS = [
    { is: /Windows/, take: 'Use WIN+SHIFT+S to screenshot into clipboard', paste: PASTE },
    { is: /CrOS/, take: 'Use CTRL+SHIFT+SHOW WINDOWS (or CTRL+SHIFT+F5) to screenshot into clipboard', paste: PASTE },
    // Phones and tablets have no shortcut to paste with.
    { is: /Android|iPhone|iPad/, take: 'Take a screenshot, then tap the box above to choose it' },
    { is: /Mac OS/, take: 'Use CONTROL+SHIFT+COMMAND+4 to screenshot into clipboard', paste: 'Use COMMAND+V to upload image from clipboard' },
    { is: /Linux|X11/, take: 'Use PRINT SCREEN and select the area. If your desktop only saves a file, copy the image or choose the file above', paste: PASTE },
];

// An iPad's browser says it is a Mac, but no Mac has a touch screen.
const isIpad = /Mac OS/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
const system = SYSTEMS.find(({ is }) => is.test(isIpad ? 'iPad' : navigator.userAgent));

if (system) {
    for (const tip of document.querySelectorAll('.tip-screenshot')) tip.textContent = system.take;
    for (const tip of document.querySelectorAll('.tip-paste')) {
        if (system.paste) tip.textContent = system.paste;
        else tip.parentElement.hidden = true;
    }
}
