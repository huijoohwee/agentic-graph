import assert from 'node:assert/strict'
import test from 'node:test'
import { deriveSgAdministrativeAreasFromAddress as derive } from '../dist/geospatial/sgpAdministrativeAreas.js'

test('postal fields come from the published district table', () => {
  for (const [postcode, postalDistrict] of [
    ['018956', '01'], ['069184', '01'], ['149644', '03'], ['238801', '09'], ['460208', '16'],
    ['560724', '20'], ['680475', '23'], ['730888', '25'], ['760105', '27'], ['819663', '17'], ['828761', '19'],
  ]) assert.deepEqual(derive({ postcode, countryCode: 'sgp' }), {
    countryCode: 'SGP', city: 'Singapore City', postalCode: postcode, postalSector: postcode.slice(0, 2), postalDistrict,
  })
})

test('an address without a listed Singapore postcode derives nothing', () => {
  for (const args of [{}, { postcode: '' }, { postcode: '46001' }, { postcode: '740001' }, { postcode: '990001' },
    { postcode: '460208', countryCode: 'MYS' }]) assert.equal(derive(args), null)
  assert.equal(derive({ postcode: 'S(460208)', city: ' Singapore ' })?.city, 'Singapore')
})
