// Shared factory for the simple typeahead-style clue solvers (anagram, beacon,
// chest). They all share the same shape: a typeahead input → look up the
// selection in a slice of the lookup database → render tip, location, and a
// map iframe. anagram additionally renders a capitalized NPC name.
import database from './data.js';
import { attachTypeahead } from './_typeahead.js';
import { renderMapIframe } from './_solution.js';
import { onRoute, setRoute } from './tabs.js';

function capitalizeWords(str) {
    return str
        .split(' ')
        .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(' ');
}

/**
 * Wire a typeahead-driven clue solver.
 * @param {object} opts
 * @param {string} opts.pageId          the tab, for links: #<pageId>/<entry> opens an entry
 * @param {string} opts.sourceKey       key into the data.js `database` (e.g. 'anagrams')
 * @param {string} opts.inputId         id of the <input> the user types into
 * @param {string} opts.resultsId       id of the <div> that holds the typeahead suggestions
 * @param {string} opts.solutionPrefix  prefix used for the solution-{prefix}-{tip|name|url|map} elements
 * @param {boolean} [opts.renderName]   when true, capitalize and render dbItem.id into solution-{prefix}-name
 */
export function createTypeaheadSolver(opts) {
    const source = database[opts.sourceKey];
    const tipEl = document.getElementById(`solution-${opts.solutionPrefix}-tip`);
    const nameEl = opts.renderName
        ? document.getElementById(`solution-${opts.solutionPrefix}-name`)
        : null;
    const linkEl = document.getElementById(`solution-${opts.solutionPrefix}-url`);

    const show = item => {
        const dbItem = source[item];
        if (!dbItem) return;

        tipEl.innerText = dbItem.tip;
        if (nameEl) {
            nameEl.innerText = dbItem.id == null
                ? 'Name not set in database'
                : capitalizeWords(dbItem.id);
        }
        const url = renderMapIframe(`solution-${opts.solutionPrefix}-map`, dbItem.location);
        linkEl.href = url;
        linkEl.innerText = dbItem.location;
        setRoute(opts.pageId, item);
    };

    attachTypeahead({
        inputId: opts.inputId,
        resultsId: opts.resultsId,
        candidates: Object.keys(source),
        onSelect: show,
    });

    // A link to an entry fills the input and shows it, as if picked from the list.
    onRoute(opts.pageId, item => {
        if (!source[item]) return;
        document.getElementById(opts.inputId).value = item;
        document.getElementById(opts.resultsId).style.display = 'none';
        show(item);
    });
}
