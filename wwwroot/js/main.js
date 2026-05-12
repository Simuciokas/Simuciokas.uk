(() => {
    'use strict'

    const getStoredTheme = () => localStorage.getItem('theme')
    const setStoredTheme = theme => localStorage.setItem('theme', theme)

    const getPreferredTheme = () => {
        const storedTheme = getStoredTheme()
        if (storedTheme) {
            return storedTheme
        }

        return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }

    const setTheme = theme => {
        if (theme === 'auto') {
            document.documentElement.setAttribute('data-bs-theme', (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
        } else {
            document.documentElement.setAttribute('data-bs-theme', theme)
        }
    }

    setTheme(getPreferredTheme())

    const showActiveTheme = (theme, focus = false) => {
        const themeSwitcher = document.querySelector('#bd-theme')

        if (!themeSwitcher) {
            return
        }

        const themeSwitcherText = document.querySelector('#bd-theme-text')
        const activeThemeIcon = document.querySelector('.theme-icon-active use')
        const btnToActive = document.querySelector(`[data-bs-theme-value="${theme}"]`)
        const svgOfActiveBtn = btnToActive.querySelector('svg use').getAttribute('href')

        document.querySelectorAll('[data-bs-theme-value]').forEach(element => {
            element.classList.remove('active')
            element.setAttribute('aria-pressed', 'false')
        })

        btnToActive.classList.add('active')
        btnToActive.setAttribute('aria-pressed', 'true')
        activeThemeIcon.setAttribute('href', svgOfActiveBtn)
        const themeSwitcherLabel = `${themeSwitcherText.textContent} (${btnToActive.dataset.bsThemeValue})`
        themeSwitcher.setAttribute('aria-label', themeSwitcherLabel)

        if (focus) {
            themeSwitcher.focus()
        }
    }

    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        const storedTheme = getStoredTheme()
        if (storedTheme !== 'light' && storedTheme !== 'dark') {
            setTheme(getPreferredTheme())
        }
    })

    let fileList = []

    window.addEventListener('DOMContentLoaded', () => {
        showActiveTheme(getPreferredTheme())

        document.querySelectorAll('[data-bs-theme-value]')
            .forEach(toggle => {
                toggle.addEventListener('click', () => {
                    const theme = toggle.getAttribute('data-bs-theme-value')
                    setStoredTheme(theme)
                    setTheme(theme)
                    showActiveTheme(theme, true)
                })
            })

        showFeedbackPopup();

        var selectedType = null;
        const suggestionModal = new bootstrap.Modal(document.getElementById('suggestionModal'));
        const messageBox = document.getElementById('suggestionMessage');

        // Per-suggestion-type config. Each entry is exactly one of:
        //   { tooltip, captureFiles }  -> grab canvases as image files
        //   { tooltip, noteValue }     -> pull a string into suggestionNoteID
        const SEARCH_VALUE_TOOLTIP = "Include Search Value";
        const valueFromInput = id => () => document.getElementById(id).value;
        const suggestionTypeConfig = {
            Puzzle: {
                tooltip: "Include Uploaded Puzzle Image",
                captureFiles: async () => [
                    await canvasToFile(document.getElementById("PuzzleCanvas"), "Puzzle.png"),
                ],
            },
            Light: {
                tooltip: "Include Uploaded Light Images",
                captureFiles: async () => {
                    const visible = Array.from(document.querySelectorAll('.light-preview'))
                        .filter(el => getComputedStyle(el).display !== 'none');
                    if (!visible.length) return [];
                    const labels = ['Initial', 'A', 'B', 'C', 'D', 'E', 'F', 'G'];
                    return Promise.all(visible.map((canvas, i) =>
                        canvasToFile(canvas, `${labels[i] || `?${i + 1}`}.png`)));
                },
            },
            Anagram: { tooltip: SEARCH_VALUE_TOOLTIP, noteValue: valueFromInput("AnagramInput") },
            Cypher:  { tooltip: SEARCH_VALUE_TOOLTIP, noteValue: valueFromInput("CypherInput") },
            Beacon:  { tooltip: SEARCH_VALUE_TOOLTIP, noteValue: valueFromInput("BeaconInput") },
            Chest:   { tooltip: SEARCH_VALUE_TOOLTIP, noteValue: valueFromInput("ChestInput") },
            GE:      { tooltip: SEARCH_VALUE_TOOLTIP, noteValue: valueFromInput("searchInput") },
            HotCold: {
                tooltip: "Include Map & Distance Value",
                noteValue: () => {
                    const mapNote = document.getElementById("HotColdMap").value;
                    const distance = document.getElementById("HotColdDistance").value;
                    return (mapNote || distance) ? `${mapNote} ${distance}`.trim() : '';
                },
            },
            Map: {
                tooltip: "Include Selected Map",
                noteValue: () => {
                    const checked = document.querySelector("input.mapRadio:checked");
                    if (!checked) return '';
                    const span = checked.closest("label")?.querySelector("span");
                    return span?.innerText.trim() || '';
                },
            },
        };

        var btn = document.querySelector('[data-suggestion]')
        btn.addEventListener('click', async () => {
            let hash = window.location.hash;
            if (!hash)
                hash = document.querySelector(".navRadio:checked")?.value

            if (!hash)
                hash = "Other"

            selectedType = hash.replace('#', '')

            document.querySelector('.modal-title').textContent = `Submit ${selectedType} Suggestion`
            document.getElementById('suggestionNote').value = ''

            const suggestionNoteID = document.getElementById('suggestionNoteID')
            suggestionNoteID.value = ''
            fileList = []

            const suggestionIncludeAdditional = document.getElementById('suggestionIncludeAdditional')
            suggestionIncludeAdditional.checked = true
            suggestionIncludeAdditional.parentElement.hidden = true

            const suggestionIncludeAdditionalLabel = document.getElementById('suggestionIncludeAdditionalLabel')
            suggestionIncludeAdditionalLabel.setAttribute("data-bs-title", "Data")

            const config = suggestionTypeConfig[selectedType];
            if (config) {
                suggestionIncludeAdditionalLabel.setAttribute("data-bs-title", config.tooltip);

                if (config.captureFiles) {
                    fileList = await config.captureFiles();
                    suggestionIncludeAdditional.parentElement.hidden = fileList.length > 0;
                } else if (config.noteValue) {
                    suggestionNoteID.value = config.noteValue();
                    suggestionIncludeAdditional.parentElement.hidden = !suggestionNoteID.value;
                }
            }

            // getOrCreateInstance reuses the existing Tooltip if one is already
            // attached to the element, so re-opening the modal doesn't leak.
            document.querySelectorAll('[data-bs-toggle="tooltip"]')
                .forEach(el => bootstrap.Tooltip.getOrCreateInstance(el));

            messageBox.classList.add('d-none')
            suggestionModal.show()
        });

        const submitButton = document.getElementById('suggestionSubmit');
        submitButton.addEventListener('click', async () => {
            let noteID = document.getElementById('suggestionNoteID').value.trim();

            const suggestionIncludeAdditional = document.getElementById('suggestionIncludeAdditional')
            if (!suggestionIncludeAdditional.checked) noteID = null;

            let note = document.getElementById('suggestionNote').value.trim();
            if (!note) {
                showMessage("Please enter a suggestion.", "danger");
                return;
            }

            // Server caps Note at SUGGESTION_NOTE_MAX chars (matches the textarea
            // maxlength). If the auto-captured noteID won't fit alongside the
            // user's text, trim the user's text — keep the ID intact so the
            // suggestion stays linkable to its context.
            const SUGGESTION_NOTE_MAX = 5000;
            if (noteID) {
                const suffix = `\n\nID: ${noteID}`;
                const room = SUGGESTION_NOTE_MAX - suffix.length;
                if (note.length > room) note = note.slice(0, Math.max(0, room));
                note = note + suffix;
            }
            if (note.length > SUGGESTION_NOTE_MAX) {
                note = note.slice(0, SUGGESTION_NOTE_MAX);
            }

            submitButton.disabled = true;
            submitButton.textContent = "Submitting...";

            try {
                const formData = new FormData();
                formData.append("Note", note);
                for (const file of fileList) {
                    formData.append("Attachments", file);
                }

                const response = await fetch(`/api/v2/suggestion/${selectedType}`, {
                    method: "POST",
                    body: formData
                });

                const result = await response.json();
                showMessage(result.message, response.ok ? "success" : "danger");

                if (response.ok) {
                    submitButton.textContent = "Thank you!";
                    setTimeout(() => {
                        suggestionModal.hide();
                        resetButton()
                    }, 2150);
                }
                else {
                    resetButton()
                }
            } catch (error) {
                showMessage("Something went wrong. Try again later.", "danger")
                resetButton()
            }
        });
        function resetButton() {
            submitButton.disabled = false;
            submitButton.textContent = "Submit";
        }

        function showMessage(text, type) {
            messageBox.textContent = text;
            messageBox.className = `alert alert-${type}`;
            messageBox.classList.remove('d-none');
        }
    })
})()

async function canvasToFile(canvas, filename, type = "image/png") {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, type));
    return new File([blob], filename, { type });
}

// Client-side cache of the "feedback prompt handled" decision so a returning
// visitor doesn't hit /api/feedback/needed on every page load. The server keeps
// its own per-IP window (RecentFeedbackWindowDays in FeedbackEndpoints); this
// cache just spares the network round-trip when the same browser already
// submitted or dismissed within the window.
const FEEDBACK_TTL_MS = 90 * 24 * 60 * 60 * 1000;

function feedbackRecentlyHandled() {
    const ts = localStorage.getItem('feedback-handled-at');
    if (!ts) return false;
    return Date.now() - parseInt(ts, 10) < FEEDBACK_TTL_MS;
}

function markFeedbackHandled() {
    localStorage.setItem('feedback-handled-at', String(Date.now()));
}

async function showFeedbackPopup() {
    if (feedbackRecentlyHandled()) return;

    // Check if feedback is needed
    const check = await fetch('/api/feedback/needed').then(r => r.json());
    if (!check.feedbackNeeded) {
        markFeedbackHandled();
        return;
    }

    // Create toast container if not exists
    let container = document.getElementById('feedback-toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'feedback-toast-container';
        container.className = 'position-fixed bottom-0 end-0 p-3';
        container.style.zIndex = 1055;
        document.body.appendChild(container);
    }

    // Build toast
    const toast = document.createElement('div');
    toast.className = 'toast show';
    toast.role = 'alert';
    toast.ariaLive = 'assertive';
    toast.ariaAtomic = 'true';
    toast.innerHTML = `
    <div class="toast-header">
      <strong class="me-auto">Your Feedback</strong>
      <button type="button" class="btn-close" id="feedback-close"></button>
    </div>
    <div class="toast-body">
      <div class="mb-2">Rating:</div>
      <div class="mb-2" id="rating-options">
        ${[...Array(10)].map((_, i) => `
          <div class="form-check form-check-inline">
            <input class="form-check-input" type="radio" name="rating" id="rating${i + 1}" value="${i + 1}">
            <label class="form-check-label" for="rating${i + 1}">${i + 1}</label>
          </div>
        `).join('')}
      </div>
      <div class="mb-2">
        <textarea class="form-control" id="feedback-notes" rows="2" placeholder="Optional notes..."></textarea>
      </div>
      <button type="button" id="feedback-submit" class="btn btn-primary btn-sm w-100">Submit</button>
    </div>
  `;
    container.appendChild(toast);

    const bsToast = new bootstrap.Toast(toast, { autohide: false });
    bsToast.show();

    // Handle submit click
    toast.querySelector('#feedback-submit').onclick = async () => {
        const rating = toast.querySelector('input[name="rating"]:checked')?.value;
        const notes = toast.querySelector('#feedback-notes').value;

        if (!rating) {
            alert('Please select a rating.');
            return;
        }

        await sendFeedback(rating, notes);
        markFeedbackHandled();
        closeToast();
    };

    // Close-button = dismiss. No server call (rating 0 is rejected by the
    // endpoint's 1-10 bounds), but we record the decision locally so the
    // prompt doesn't re-appear next page load.
    toast.querySelector('#feedback-close').onclick = () => {
        markFeedbackHandled();
        closeToast();
    };

    // Helper: submit feedback
    async function sendFeedback(rating, notes) {
        await fetch('/api/feedback', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest'
            },
            body: JSON.stringify({ rating, notes })
        });
    }

    // Helper: close toast
    function closeToast() {
        bsToast.hide();
        setTimeout(() => toast.remove(), 200);
    }

}