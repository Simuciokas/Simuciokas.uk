import { createTypeaheadSolver } from './_typeahead-solver.js';

createTypeaheadSolver({
    sourceKey: 'chests',
    inputId: 'ChestInput',
    resultsId: 'searchResultsChest',
    solutionPrefix: 'chest',
});
