# Indian address directory

Avon uses an offline snapshot. No customer address is sent to a lookup service.

The source is the postal directory distributed by [india-pincode 2.5.9](https://www.npmjs.com/package/india-pincode/v/2.5.9) by Deepak Kumar. The [Department of Posts directory](https://data.gov.in/catalog/all-india-pincode-directory-through-webservice) describes the office, district, state and PIN fields. This is a derived lookup, not a live India Post service or a carrier serviceability guarantee.

Run `npm pack india-pincode@2.5.9 --ignore-scripts` in a temporary directory. Extract `package/data/pincodes.json.gz` from the archive. In the repo, run `node scripts/build-india-post.mjs PATH_TO_GZ`, then run `npm test`. Review coverage and aliases before updating the snapshot.

State options cover all 36 states and union territories. City options include postal districts, head and sub-office names and common aliases. For villages, choose the postal district and include the village in the street address. Offices with unknown state or district are excluded. New or renamed areas may require a directory update. The check confirms membership in a postal area, not a street address.

## MIT license for india-pincode

Copyright (c) Deepak Kumar

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
