import { createTypeaheadSolver } from './_typeahead-solver.js';

createTypeaheadSolver({
    pageId: 'Chest',
    sourceKey: 'chests',
    inputId: 'ChestInput',
    resultsId: 'searchResultsChest',
    solutionPrefix: 'chest',
});
