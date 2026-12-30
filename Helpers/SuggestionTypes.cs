namespace SimuciokasUK.Helpers
{
    public static class SuggestionTypes
    {
        public const string MapPin = "MapPin";

        public static readonly string[] Allowed =
            { "Map", "Cypher", "Anagram", "Puzzle", "Light", "Beacon", "Chest", "HotCold", "GE", "Other", MapPin };

        // Types with no tab on the Minescape page: "Other" comes from its
        // suggestion button when no tab applies, "MapPin" from the /Map
        // right-click menu (pin suggestions and pin reports).
        public static readonly string[] WithoutTab = { "Other", MapPin };

        public static bool HasTab(string type) =>
            !WithoutTab.Contains(type, StringComparer.OrdinalIgnoreCase);

        public static bool TryNormalize(string input, out string normalized)
        {
            var match = Allowed.FirstOrDefault(t =>
                t.Equals(input, StringComparison.InvariantCultureIgnoreCase));
            normalized = match ?? string.Empty;
            return match != null;
        }
    }
}
