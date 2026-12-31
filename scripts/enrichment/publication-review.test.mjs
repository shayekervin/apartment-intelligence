import assert from "node:assert/strict";
import {test} from "node:test";
import {publicationReviewSql} from "./publication-review.mjs";
const proof={verification_url:"https://operator.invalid/1/",access_review_url:"https://operator.invalid/",basis:"reviewed_no_conflicting_terms",verified_on:"2026-12-13",decision_note:"Public source review."};
const good={name:"Sam's apartments",street:"123 Example St",city:"Dallas",zip:"75201",stage_source:"https://operator.invalid/1/",facts:{name:proof,street:proof,city:proof,zip:proof}};
test("requires field-level evidence and generates a strict idempotent release",()=>{
 const s=publicationReviewSql("ai-01",[good]);
 assert.match(s,/Sam''s apartments/);
 assert.match(s,/s\.site_key in \(i\.zip\|\|':'\|\|intake\.street\(i\.street\), i\.zip\|\|':'\|\|intake\.street_legacy\(i\.street\)\)/);
 assert.match(s,/bool_and\(basis in \('reviewed_no_conflicting_terms','independent_public_source','express_grant'\)/);
 assert.throws(()=>publicationReviewSql("ai-01",[good,good]),/Duplicate/);
 assert.throws(()=>publicationReviewSql("ai-01",[{...good,facts:{name:proof}}]),/evidence required/);
 assert.throws(()=>publicationReviewSql("ai-01",[{...good,stage_source:"http://example.com"}]),/evidence required/);
});
