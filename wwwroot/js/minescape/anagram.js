import { createTypeaheadSolver } from './_typeahead-solver.js';

createTypeaheadSolver({
    sourceKey: 'anagrams',
    inputId: 'AnagramInput',
    resultsId: 'searchResultsAnagram',
    solutionPrefix: 'anagram',
    renderName: true,
});
