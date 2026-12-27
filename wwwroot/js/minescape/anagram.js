import { createTypeaheadSolver } from './_typeahead-solver.js';

createTypeaheadSolver({
    pageId: 'Anagram',
    sourceKey: 'anagrams',
    inputId: 'AnagramInput',
    resultsId: 'searchResultsAnagram',
    solutionPrefix: 'anagram',
    renderName: true,
});
