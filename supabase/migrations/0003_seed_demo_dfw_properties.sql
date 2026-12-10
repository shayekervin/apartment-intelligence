-- =============================================================================
-- Migration 0003: Clearly Labeled Demo Seed Properties (Dallas–Fort Worth, TX)
-- Per Section 16 ("Do not use fake production data. Label seeded demo records
-- clearly."), every seeded property has is_demo_seed = TRUE and explicit
-- [DEMO SEED] source attribution across VERIFIED, NEEDS_CONFIRMATION, and
-- OUTDATED states so verification & pricing-staleness rules are testable out of
-- the box.
-- =============================================================================

DO $$
DECLARE
  p_uptown UUID := '11111111-1111-4111-8111-111111111101';
  p_victory UUID := '11111111-1111-4111-8111-111111111102';
  p_deep_ellum UUID := '11111111-1111-4111-8111-111111111103';
  p_las_colinas UUID := '11111111-1111-4111-8111-111111111104';
  p_frisco UUID := '11111111-1111-4111-8111-111111111105';
  p_fort_worth UUID := '11111111-1111-4111-8111-111111111106';
  p_bishop_arts UUID := '11111111-1111-4111-8111-111111111107';
  p_addison UUID := '11111111-1111-4111-8111-111111111108';

  s_uptown UUID := '22222222-2222-4222-8222-222222222201';
  s_victory UUID := '22222222-2222-4222-8222-222222222202';
  s_deep_ellum UUID := '22222222-2222-4222-8222-222222222203';
  s_las_colinas UUID := '22222222-2222-4222-8222-222222222204';
  s_frisco UUID := '22222222-2222-4222-8222-222222222205';
  s_fort_worth UUID := '22222222-2222-4222-8222-222222222206';
  s_bishop_arts UUID := '22222222-2222-4222-8222-222222222207';
  s_addison UUID := '22222222-2222-4222-8222-222222222208';
BEGIN
  IF EXISTS (SELECT 1 FROM public.properties WHERE id = p_uptown) THEN
    RETURN;
  END IF;

  -- 1. Uptown / Katy Trail (VERIFIED — fits downtown Dallas commute, covered garage, gym, <$1500 studio/1BR option)
  INSERT INTO public.properties (
    id, property_name, slug, address, city, state, postal_code, neighborhood,
    latitude, longitude, website_url, phone, description, pet_policy,
    parking_information, amenities, property_status, is_demo_seed
  ) VALUES (
    p_uptown,
    'McKinney Trail Lofts [DEMO SEED]',
    'mckinney-trail-lofts-demo',
    '3100 McKinney Ave',
    'Dallas',
    'TX',
    '75204',
    'Uptown',
    32.8029,
    -96.7997,
    'https://example.com/demo/mckinney-trail-lofts',
    '(214) 555-0141',
    '[DEMO SEED RECORD] Mid-rise Uptown community two blocks from Katy Trail and 6 minutes from Downtown Dallas employment centers.',
    'Cats and dogs welcome (up to 2 pets, 75 lb combined limit; breed restrictions apply). $350 one-time fee + $25/mo pet rent.',
    'Controlled-access covered parking garage included (1 reserved space per bedroom); EV chargers on Level 2.',
    ARRAY['Gym', 'Covered Parking', 'Resort Pool', 'In-Unit Washer/Dryer', 'Coworking Lounge', 'Katy Trail Access', 'Package Lockers'],
    'ACTIVE',
    TRUE
  );

  -- 2. Victory Park / Downtown Adjacent (VERIFIED — luxury high-rise, higher price tier)
  INSERT INTO public.properties (
    id, property_name, slug, address, city, state, postal_code, neighborhood,
    latitude, longitude, website_url, phone, description, pet_policy,
    parking_information, amenities, property_status, is_demo_seed
  ) VALUES (
    p_victory,
    'Victory Station Residences [DEMO SEED]',
    'victory-station-residences-demo',
    '2425 Victory Ave',
    'Dallas',
    'TX',
    '75219',
    'Victory Park',
    32.7891,
    -96.8094,
    'https://example.com/demo/victory-station-residences',
    '(214) 555-0182',
    '[DEMO SEED RECORD] Walkable Victory Park high-rise steps from DART Victory Station and Downtown Dallas.',
    'Pet friendly with rooftop dog run; no weight limit (restricted breeds excluded). $400 pet fee + $30/mo pet rent.',
    'Covered multi-level structured garage ($50/mo per vehicle) plus 24/7 concierge guest validation.',
    ARRAY['Gym', 'Covered Parking', 'Rooftop Pool', '24/7 Concierge', 'In-Unit Washer/Dryer', 'Dog Park', 'EV Charging'],
    'ACTIVE',
    TRUE
  );

  -- 3. Deep Ellum / East Downtown (VERIFIED — under $1,500 1BR, covered parking, gym, 5 min to Downtown Dallas)
  INSERT INTO public.properties (
    id, property_name, slug, address, city, state, postal_code, neighborhood,
    latitude, longitude, website_url, phone, description, pet_policy,
    parking_information, amenities, property_status, is_demo_seed
  ) VALUES (
    p_deep_ellum,
    'Commerce East Commons [DEMO SEED]',
    'commerce-east-commons-demo',
    '2910 Commerce St',
    'Dallas',
    'TX',
    '75226',
    'Deep Ellum',
    32.7834,
    -96.7815,
    'https://example.com/demo/commerce-east-commons',
    '(214) 555-0193',
    '[DEMO SEED RECORD] Contemporary loft-style apartments on the eastern edge of Downtown Dallas with quick I-30/I-45 and CBD access.',
    'Up to 2 pets allowed; $300 pet deposit + $20/mo pet rent. On-site pet wash station.',
    'Gated covered garage parking included in base rent.',
    ARRAY['Gym', 'Covered Parking', 'In-Unit Washer/Dryer', 'Courtyard Pool', 'Coworking Lounge', 'Pet Wash', 'Smart Thermostat'],
    'ACTIVE',
    TRUE
  );

  -- 4. Las Colinas / Irving (NEEDS_CONFIRMATION — suburban DFW hub, DFW Airport & Downtown commute via Orange Line)
  INSERT INTO public.properties (
    id, property_name, slug, address, city, state, postal_code, neighborhood,
    latitude, longitude, website_url, phone, description, pet_policy,
    parking_information, amenities, property_status, is_demo_seed
  ) VALUES (
    p_las_colinas,
    'Lake Carolyn Overlook [DEMO SEED]',
    'lake-carolyn-overlook-demo',
    '500 E Las Colinas Blvd',
    'Irving',
    'TX',
    '75039',
    'Las Colinas',
    32.8682,
    -96.9378,
    'https://example.com/demo/lake-carolyn-overlook',
    '(972) 555-0134',
    '[DEMO SEED RECORD] Waterfront Las Colinas apartments along Lake Carolyn promenade near DART Orange Line.',
    'Cats and dogs under 85 lbs welcome; $300 non-refundable fee + $25/mo pet rent.',
    'Covered structured garage included; detached private garages optional ($125/mo).',
    ARRAY['Gym', 'Covered Parking', 'Lakefront Promenade', 'Resort Pool', 'In-Unit Washer/Dryer', 'Business Center'],
    'ACTIVE',
    TRUE
  );

  -- 5. Frisco / Legacy Corridor (VERIFIED — North DFW suburban tech corridor)
  INSERT INTO public.properties (
    id, property_name, slug, address, city, state, postal_code, neighborhood,
    latitude, longitude, website_url, phone, description, pet_policy,
    parking_information, amenities, property_status, is_demo_seed
  ) VALUES (
    p_frisco,
    'Legacy North District [DEMO SEED]',
    'legacy-north-district-demo',
    '6200 Headquarters Dr',
    'Frisco',
    'TX',
    '75034',
    'Frisco Square / Legacy',
    33.1087,
    -96.8275,
    'https://example.com/demo/legacy-north-district',
    '(469) 555-0177',
    '[DEMO SEED RECORD] Modern North Dallas / Frisco community minutes from Legacy West corporate campuses.',
    'Up to 2 pets; large dog park on-site. $350 pet fee + $25/mo pet rent.',
    'Covered parking garage and optional attached townhome garages.',
    ARRAY['Gym', 'Covered Parking', 'Resort Pool', 'Dog Park', 'In-Unit Washer/Dryer', 'Golf Simulator', 'Package Lockers'],
    'ACTIVE',
    TRUE
  );

  -- 6. Fort Worth / Clearfork & Near Southside (NEEDS_CONFIRMATION)
  INSERT INTO public.properties (
    id, property_name, slug, address, city, state, postal_code, neighborhood,
    latitude, longitude, website_url, phone, description, pet_policy,
    parking_information, amenities, property_status, is_demo_seed
  ) VALUES (
    p_fort_worth,
    'Trinity River Flats [DEMO SEED]',
    'trinity-river-flats-demo',
    '1400 W Magnolia Ave',
    'Fort Worth',
    'TX',
    '76104',
    'Near Southside',
    32.7307,
    -97.3401,
    'https://example.com/demo/trinity-river-flats',
    '(817) 555-0155',
    '[DEMO SEED RECORD] Walkable Near Southside Fort Worth community near Medical District, Trinity Trails, and Downtown Fort Worth.',
    'Cats & dogs welcome; $250 fee + $20/mo pet rent.',
    'Covered carport and gated garage levels included.',
    ARRAY['Gym', 'Covered Parking', 'Trinity Trail Access', 'Pool', 'In-Unit Washer/Dryer', 'Bike Storage'],
    'ACTIVE',
    TRUE
  );

  -- 7. Bishop Arts / Oak Cliff (VERIFIED — value <$1,450 1BR, 8 mins to Downtown Dallas, Carports)
  INSERT INTO public.properties (
    id, property_name, slug, address, city, state, postal_code, neighborhood,
    latitude, longitude, website_url, phone, description, pet_policy,
    parking_information, amenities, property_status, is_demo_seed
  ) VALUES (
    p_bishop_arts,
    'Bishop Courtyard Collective [DEMO SEED]',
    'bishop-courtyard-collective-demo',
    '415 N Zang Blvd',
    'Dallas',
    'TX',
    '75208',
    'Bishop Arts',
    32.7489,
    -96.8271,
    'https://example.com/demo/bishop-courtyard-collective',
    '(214) 555-0166',
    '[DEMO SEED RECORD] Boutique Oak Cliff / Bishop Arts residences along the Dallas Streetcar line directly into Downtown Dallas.',
    'Pet-friendly (up to 2 pets, no weight cap). $250 pet fee + $20/mo pet rent.',
    'Reserved covered carport spaces ($35/mo) and gated surface lot.',
    ARRAY['Gym', 'Covered Parking', 'Streetcar Access', 'Courtyard Pool', 'In-Unit Washer/Dryer', 'Dog Run'],
    'ACTIVE',
    TRUE
  );

  -- 8. Addison Circle (OUTDATED — intentionally >45 days stale to test OUTDATED pricing warnings!)
  INSERT INTO public.properties (
    id, property_name, slug, address, city, state, postal_code, neighborhood,
    latitude, longitude, website_url, phone, description, pet_policy,
    parking_information, amenities, property_status, is_demo_seed
  ) VALUES (
    p_addison,
    'Addison Circle Parkside [DEMO SEED]',
    'addison-circle-parkside-demo',
    '15650 Addison Rd',
    'Addison',
    'TX',
    '75001',
    'Addison Circle',
    32.9618,
    -96.8292,
    'https://example.com/demo/addison-circle-parkside',
    '(972) 555-0119',
    '[DEMO SEED RECORD] Park-adjacent Addison Circle community with Dallas North Tollway access. Pricing record intentionally aged >45 days to demonstrate OUTDATED verification alerts.',
    'Cats and small/medium dogs under 50 lbs allowed; $300 pet fee.',
    'Multi-level covered parking garage included.',
    ARRAY['Gym', 'Covered Parking', 'Park Access', 'Pool', 'In-Unit Washer/Dryer'],
    'ACTIVE',
    TRUE
  );

  -- Floor Plans
  INSERT INTO public.floor_plans (property_id, floor_plan_name, bedrooms, bathrooms, square_feet, pricing_min, pricing_max, availability_status) VALUES
    (p_uptown, 'A1 - Katy Studio/Jr 1BR', 1, 1, 685, 1445, 1495, 'AVAILABLE'),
    (p_uptown, 'A2 - McKinney 1BR', 1, 1, 790, 1580, 1690, 'AVAILABLE'),
    (p_uptown, 'B1 - Trailside 2BR', 2, 2, 1140, 2290, 2480, 'LIMITED'),

    (p_victory, 'V1 - Skyline 1BR', 1, 1, 825, 1825, 1995, 'AVAILABLE'),
    (p_victory, 'V2 - Corner 2BR', 2, 2, 1260, 2750, 3100, 'AVAILABLE'),

    (p_deep_ellum, 'C1 - Urban 1BR Loft', 1, 1, 735, 1375, 1465, 'AVAILABLE'),
    (p_deep_ellum, 'C2 - Commerce 2BR', 2, 2, 1095, 1895, 2075, 'AVAILABLE'),

    (p_las_colinas, 'L1 - Promenade 1BR', 1, 1, 760, 1420, 1530, 'LIMITED'),
    (p_las_colinas, 'L2 - Lakeside 2BR', 2, 2, 1150, 1940, 2120, 'AVAILABLE'),

    (p_frisco, 'F1 - Legacy 1BR', 1, 1, 780, 1490, 1610, 'AVAILABLE'),
    (p_frisco, 'F2 - Corporate 2BR', 2, 2, 1180, 2050, 2240, 'AVAILABLE'),

    (p_fort_worth, 'T1 - Magnolia 1BR', 1, 1, 725, 1340, 1440, 'AVAILABLE'),
    (p_fort_worth, 'T2 - Trinity 2BR', 2, 2, 1080, 1780, 1950, 'AVAILABLE'),

    (p_bishop_arts, 'Z1 - Zang 1BR', 1, 1, 710, 1325, 1425, 'AVAILABLE'),
    (p_bishop_arts, 'Z2 - Oak Cliff 2BR', 2, 2, 1050, 1790, 1925, 'LIMITED'),

    (p_addison, 'AD1 - Circle 1BR', 1, 1, 745, 1390, 1480, 'UNKNOWN'),
    (p_addison, 'AD2 - Park 2BR', 2, 2, 1110, 1850, 2010, 'UNKNOWN');

  -- Property Sources (spanning recent VERIFIED, 20-day NEEDS_CONFIRMATION, and 52-day OUTDATED)
  INSERT INTO public.property_sources (id, property_id, source_name, source_url, source_type, verification_notes, last_checked_at, verification_status) VALUES
    (s_uptown, p_uptown, '[DEMO SEED] Leasing Desk Rate Sheet Confirmation', 'https://example.com/demo/mckinney-trail-lofts', 'LEASING_OFFICE', 'Confirmed A1 floor plan under $1,500 and 1st-floor garage inclusion.', NOW() - INTERVAL '3 days', 'VERIFIED'),
    (s_victory, p_victory, '[DEMO SEED] Property Website Floor Plan Feed', 'https://example.com/demo/victory-station-residences', 'PROPERTY_WEBSITE', 'Verified current high-rise rate tier and $50/mo garage fee.', NOW() - INTERVAL '5 days', 'VERIFIED'),
    (s_deep_ellum, p_deep_ellum, '[DEMO SEED] Leasing Office Phone Audit', 'https://example.com/demo/commerce-east-commons', 'LEASING_OFFICE', 'Confirmed C1 1BR starting at $1,375 with gated garage included.', NOW() - INTERVAL '2 days', 'VERIFIED'),
    (s_las_colinas, p_las_colinas, '[DEMO SEED] Property Website Snapshot', 'https://example.com/demo/lake-carolyn-overlook', 'PROPERTY_WEBSITE', 'Checked 21 days ago; confirm current February availability with leasing office.', NOW() - INTERVAL '21 days', 'NEEDS_CONFIRMATION'),
    (s_frisco, p_frisco, '[DEMO SEED] Agent On-Site Tour Verification', 'https://example.com/demo/legacy-north-district', 'AGENT_TOUR', 'Toured property; confirmed 4 weeks free concession on 13+ month leases.', NOW() - INTERVAL '6 days', 'VERIFIED'),
    (s_fort_worth, p_fort_worth, '[DEMO SEED] Property Website Snapshot', 'https://example.com/demo/trinity-river-flats', 'PROPERTY_WEBSITE', 'Checked 19 days ago; pricing requires re-confirmation prior to quoting.', NOW() - INTERVAL '19 days', 'NEEDS_CONFIRMATION'),
    (s_bishop_arts, p_bishop_arts, '[DEMO SEED] Leasing Office Rate Confirmation', 'https://example.com/demo/bishop-courtyard-collective', 'LEASING_OFFICE', 'Confirmed Z1 1BR pricing and $35/mo optional covered carport fee.', NOW() - INTERVAL '4 days', 'VERIFIED'),
    (s_addison, p_addison, '[DEMO SEED] Historical Rate Record (Stale)', 'https://example.com/demo/addison-circle-parkside', 'MANUAL_ENTRY', 'Last checked 52 days ago — past 30-day verification window.', NOW() - INTERVAL '52 days', 'OUTDATED');

  -- Property Pricing & Verified Fee Notes
  INSERT INTO public.property_pricing (property_id, minimum_price, maximum_price, special_offer, fee_notes, effective_date, expiration_date, source_id, verification_status) VALUES
    (p_uptown, 1445, 2480, '4 weeks free on 13–15 month leases (pro-ratable check required)', 'Verified fees: $75 app fee, $175 admin fee, $25/mo valet trash. Covered garage included.', CURRENT_DATE - 3, CURRENT_DATE + 27, s_uptown, 'VERIFIED'),
    (p_victory, 1825, 3100, '6 weeks free on select upper-floor residences', 'Verified fees: $85 app fee, $250 admin fee, $50/mo structured garage, $30/mo amenity fee.', CURRENT_DATE - 5, CURRENT_DATE + 25, s_victory, 'VERIFIED'),
    (p_deep_ellum, 1375, 2075, '$500 look-and-lease credit within 48 hours of tour', 'Verified fees: $65 app fee, $150 admin fee, $25/mo trash/pest package. Garage included.', CURRENT_DATE - 2, CURRENT_DATE + 28, s_deep_ellum, 'VERIFIED'),
    (p_las_colinas, 1420, 2120, 'Up to 1 month free on select floor plans (needs re-confirmation)', 'Fee schedule not recently confirmed — confirm admin/amenity fees directly with leasing.', CURRENT_DATE - 21, CURRENT_DATE + 9, s_las_colinas, 'NEEDS_CONFIRMATION'),
    (p_frisco, 1490, 2240, '4 weeks free on 13+ month leases', 'Verified fees: $75 app fee, $200 admin fee, $30/mo technology & trash bundle.', CURRENT_DATE - 6, CURRENT_DATE + 24, s_frisco, 'VERIFIED'),
    (p_fort_worth, 1340, 1950, 'No active concession confirmed on last check', 'Fee schedule requires confirmation prior to application.', CURRENT_DATE - 19, CURRENT_DATE + 11, s_fort_worth, 'NEEDS_CONFIRMATION'),
    (p_bishop_arts, 1325, 1925, '2 weeks free on immediate/60-day move-ins', 'Verified fees: $60 app fee, $150 admin fee, $35/mo optional covered carport, $20/mo trash.', CURRENT_DATE - 4, CURRENT_DATE + 26, s_bishop_arts, 'VERIFIED'),
    (p_addison, 1390, 2010, 'Historical offer expired — re-verify before quoting', 'OUTDATED pricing record (52 days old). Do not quote move-in totals until re-verified.', CURRENT_DATE - 52, CURRENT_DATE - 22, s_addison, 'OUTDATED');
END $$;
