# Corpus score

**1 / 17 go through**

| Blocker | Snippets |
|---|---|
| data | 8 |
| remote module | 5 |
| other | 3 |

| Snippet | Result |
|---|---|
| ai-bastion | refused (main.tf line 7): "data" blocks (data.aws_ami.al2023) aren't supported yet. Paste the resources themselves instead. |
| ai-ec2-ssh | refused (main.tf line 33): "data" blocks (data.aws_ami.ubuntu) aren't supported yet. Paste the resources themselves instead. |
| ai-public-private | refused (main.tf line 31): "data" blocks (data.aws_availability_zones.available) aren't supported yet. Paste the resources themselves instead. |
| ai-three-tier | refused (main.tf line 53): "data" blocks (data.aws_availability_zones.available) aren't supported yet. Paste the resources themselves instead. |
| ai-two-az | refused (main.tf line 30): "data" blocks (data.aws_availability_zones.available) aren't supported yet. Paste the resources themselves instead. |
| ai-vpc-web | refused (main.tf line 26): "data" blocks (data.aws_ssm_parameter.al2023) aren't supported yet. Paste the resources themselves instead. |
| learn-terraform-count | refused (main.tf line 17): `module.vpc` comes from the Terraform Registry, which CloudVane can't download. Copy the module's folder into your project and point `source` at it. |
| learn-terraform-dependencies | refused (main.tf line 8): "data" blocks (data.aws_ami.amazon_linux) aren't supported yet. Paste the resources themselves instead. |
| learn-terraform-for-each | refused (main.tf line 14): `module.vpc` comes from the Terraform Registry, which CloudVane can't download. Copy the module's folder into your project and point `source` at it. |
| learn-terraform-functions | refused (main.tf line 14): "data" blocks (data.aws_ami.ubuntu) aren't supported yet. Paste the resources themselves instead. |
| learn-terraform-modules-create | refused (main.tf line 10): `module.vpc` comes from the Terraform Registry, which CloudVane can't download. Copy the module's folder into your project and point `source` at it. |
| learn-terraform-modules-use | refused (main.tf line 14): `module.vpc` comes from the Terraform Registry, which CloudVane can't download. Copy the module's folder into your project and point `source` at it. |
| learn-terraform-resources | goes through |
| learn-terraform-variables | refused (main.tf line 12): `module.vpc` comes from the Terraform Registry, which CloudVane can't download. Copy the module's folder into your project and point `source` at it. |
| terraform-aws-ec2-complete | refused (main.tf line 30): `module.ec2_complete` has source "../../", a folder outside the project. Copy the module's folder into your project and point `source` at it. |
| terraform-aws-sg-complete | refused (main.tf line 29): `module.security_group` has source "../../", a folder outside the project. Copy the module's folder into your project and point `source` at it. |
| terraform-aws-vpc-simple | refused (main.tf line 25): `module.vpc` has source "../../", a folder outside the project. Copy the module's folder into your project and point `source` at it. |
