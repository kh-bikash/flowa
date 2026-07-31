-- The integration suite truncates every table between tests, so it needs a
-- database of its own rather than the one holding real activity.
CREATE DATABASE lucid_test OWNER lucid;
