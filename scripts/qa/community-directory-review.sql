-- Admin-only aggregate review. Read-only; no provider joins or row exports.
-- These are heuristics, not approval decisions.
WITH snapshot AS (
 SELECT site, name, street, directory_ok, count(*) OVER (PARTITION BY site) AS copies
 FROM intake.hf_names
), classified AS (
 SELECT site, CASE
 WHEN copies > 1 THEN '01 conflicting site'
 WHEN street ~ '[{};]' THEN '02 malformed address'
 WHEN name ~* '(property management|management company|realty partners|capital group|capital,? llc|\mllc\M|\mpma\M|\mportfolio\M|\mpartners\M|\mcompanies\M|ritzy room|guest house)' THEN '03 operator or non-community name'
 WHEN name ~* '(floor[[:space:]]*plans?|bedroom.*(houses|townhomes)|houses for rent)' THEN '04 marketing title'
 WHEN street ~* '([[:space:]]-[[:space:]]*[[:alnum:]]+[[:space:]]*$|[[:space:]](apt\.?|unit|suite|floor)[[:space:]]|[[:space:]][0-9]+[[:space:]]*$)' AND street !~* '(\m(fm|hwy|highway|road|rd|tx|interstate|loop|i)[[:space:]-]+[0-9]+[[:space:]]*$)' THEN '05 possible unit or address suffix'
 ELSE '06 community identity verification'
 END AS reason FROM snapshot WHERE NOT directory_ok
)
SELECT reason,count(*) AS rows,count(DISTINCT site) AS locations
FROM classified GROUP BY reason ORDER BY reason;
