# The region for copies of the EU.
mock_data "aws_region" {
  defaults = { region = "eu-west-1" }
}
mock_resource "aws_kms_key" {
  defaults = { arn = "arn:aws:kms:eu-west-1:111111111111:key/mock", key_id = "mock" }
}
